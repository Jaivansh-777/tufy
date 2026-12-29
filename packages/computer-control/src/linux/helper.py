"""Linux input and accessibility helper for Tufy.

Speaks newline-delimited JSON on stdin/stdout: {"id", "op", ...} -> {"id", "ok"/"error"}.
Input goes through /dev/uinput (Wayland), windows through KWin scripting, controls through AT-SPI.
"""
import fcntl, json, os, struct, sys, tempfile, time

EV_SYN, EV_KEY, EV_REL, EV_ABS = 0, 1, 2, 3
BTN = {"left": 0x110, "right": 0x111, "middle": 0x112}
ABS_MAX = 65535
BASE = {c: k for c, k in zip("1234567890-=", range(2, 14))}
BASE.update(zip("qwertyuiop[]", range(16, 28)))
BASE.update(zip("asdfghjkl;'`", range(30, 42)))
BASE.update(zip("\\zxcvbnm,./", range(43, 54)))
BASE.update({" ": 57, "\n": 28, "\t": 15})
SHIFTED = dict(zip('!@#$%^&*()_+QWERTYUIOP{}ASDFGHJKL:"~|ZXCVBNM<>?', "1234567890-=qwertyuiop[]asdfghjkl;'`\\zxcvbnm,./"))
KEYS = {"enter": 28, "return": 28, "tab": 15, "escape": 1, "esc": 1, "backspace": 14, "delete": 111, "space": 57, "up": 103, "down": 108, "left": 105, "right": 106,
        "home": 102, "end": 107, "pageup": 104, "pagedown": 109, "insert": 110, "ctrl": 29, "control": 29, "shift": 42, "alt": 56, "super": 125, "meta": 125}
KEYS.update({f"f{i}": 58 + i for i in range(1, 11)}); KEYS.update({"f11": 87, "f12": 88})


class Uinput:
    def __init__(self):
        self.fd = os.open("/dev/uinput", os.O_WRONLY | os.O_NONBLOCK)
        io = lambda n: 0x40045500 | n  # _IOW('U', n, int)
        for ev in (EV_KEY, EV_REL, EV_ABS): fcntl.ioctl(self.fd, io(100), ev)
        for k in [*range(1, 128), *BTN.values()]: fcntl.ioctl(self.fd, io(101), k)
        for r in (6, 8): fcntl.ioctl(self.fd, io(102), r)
        for a in (0, 1): fcntl.ioctl(self.fd, io(103), a)
        zeros = lambda v: struct.pack("64i", v, v, *([0] * 62))
        dev = struct.pack("80sHHHHI", b"Tufy virtual input", 3, 0x1, 0x1, 1, 0) + zeros(ABS_MAX) + zeros(0) * 3
        os.write(self.fd, dev); fcntl.ioctl(self.fd, 0x5501); time.sleep(0.6)

    def ev(self, t, c, v): os.write(self.fd, struct.pack("llHHi", 0, 0, t, c, v))
    def syn(self): self.ev(EV_SYN, 0, 0); time.sleep(0.012)
    def move(self, fx, fy):
        self.ev(EV_ABS, 0, round(min(max(fx, 0), 1) * ABS_MAX)); self.ev(EV_ABS, 1, round(min(max(fy, 0), 1) * ABS_MAX)); self.syn()
    def key(self, code, down): self.ev(EV_KEY, code, 1 if down else 0); self.syn()
    def click(self, button, count):
        for _ in range(count): self.key(BTN[button], True); self.key(BTN[button], False); time.sleep(0.05)
    def scroll(self, dy, dx):
        for axis, n in ((8, -dy), (6, dx)):
            for _ in range(abs(n)): self.ev(EV_REL, axis, 1 if n > 0 else -1); self.syn()
    def type(self, text):
        bad = sorted({c for c in text if c not in BASE and c not in SHIFTED})
        if bad: raise ValueError("Cannot type these characters with a US layout: " + " ".join(bad))
        for c in text:
            shift = c in SHIFTED; code = BASE[SHIFTED.get(c, c)]
            if shift: self.key(42, True)
            self.key(code, True); self.key(code, False)
            if shift: self.key(42, False)
    def chord(self, combo):
        codes = []
        for part in combo.lower().split("+"):
            code = KEYS.get(part, BASE.get(part))
            if code is None: raise ValueError("Unknown key: " + part)
            codes.append(code)
        try:
            for c in codes: self.key(c, True)
        finally:
            for c in reversed(codes): self.key(c, False)


class KWin:
    XML = '<node><interface name="org.tufy.Helper"><method name="Report"><arg type="s" direction="in"/></method></interface></node>'

    def __init__(self):
        from gi.repository import Gio, GLib
        self.Gio, self.GLib, self.got, self.n = Gio, GLib, None, 0
        self.bus = Gio.bus_get_sync(Gio.BusType.SESSION)
        self.call("/Scripting", "org.freedesktop.DBus.Peer", "Ping")
        self.bus.register_object("/Helper", Gio.DBusNodeInfo.new_for_xml(self.XML).interfaces[0], self.report)

    def report(self, _c, sender, _p, _i, _m, args, inv): self.got = args.unpack()[0]; inv.return_value(None)
    def call(self, path, iface, method, args=None): return self.bus.call_sync("org.kde.KWin", path, iface, method, args, None, 0, 3000)
    def run(self, body):
        self.n += 1; self.got = None; name = f"tufy-{os.getpid()}-{self.n}"
        js = body + f'\ncallDBus("{self.bus.get_unique_name()}","/Helper","org.tufy.Helper","Report",JSON.stringify(out));'
        with tempfile.NamedTemporaryFile("w", suffix=".js", delete=False) as f: f.write(js)
        try:
            sid = self.call("/Scripting", "org.kde.kwin.Scripting", "loadScript", self.GLib.Variant("(ss)", (f.name, name))).unpack()[0]
            self.call(f"/Scripting/Script{sid}", "org.kde.kwin.Script", "run")
            ctx, end = self.GLib.MainContext.default(), time.time() + 3
            while self.got is None and time.time() < end:
                if not ctx.iteration(False): time.sleep(0.005)
        finally:
            try: self.call("/Scripting", "org.kde.kwin.Scripting", "unloadScript", self.GLib.Variant("(s)", (name,)))
            finally: os.unlink(f.name)
        if self.got is None: raise RuntimeError("KWin did not answer")
        return json.loads(self.got)

    def windows(self):
        return self.run("""const g=w=>w.frameGeometry; const s=workspace.virtualScreenSize;
const out={screen:{width:s.width,height:s.height},cursor:{x:workspace.cursorPos.x,y:workspace.cursorPos.y},
windows:workspace.stackingOrder.filter(w=>w.normalWindow||w.dialog).map(w=>({id:String(w.internalId),title:w.caption,app:String(w.resourceClass),pid:w.pid,active:w.active,x:g(w).x,y:g(w).y,width:g(w).width,height:g(w).height}))};""")
    def focus(self, wid):
        out = self.run(f"const id={json.dumps(wid)}; const w=workspace.windowList().find(w=>String(w.internalId)===id); if(w){{w.minimized=false; workspace.activeWindow=w;}} const out={{ok:!!w}};")
        if not out["ok"]: raise RuntimeError("Window not found")

    def pin(self, pid, title, width, height):
        # The first time it goes to the top centre. Later it grows from its own top centre, wherever the user moved it.
        return self.run(f"const pid={int(pid)}, title={json.dumps(title)}, W={int(width)}, H={int(height)};" + """const w=workspace.windowList().find(w=>w.pid===pid&&w.caption===title);
if(w){const first=!w.keepAbove||!w.skipSwitcher; const a=workspace.clientArea(KWin.MaximizeArea,workspace.activeScreen,workspace.currentDesktop); const g=w.frameGeometry; const mid=first?a.x+a.width/2:g.x+g.width/2, top=first?a.y+6:g.y;
w.keepAbove=true; w.skipTaskbar=true; w.skipSwitcher=true; w.skipPager=true; w.onAllDesktops=true; w.noBorder=true; w.frameGeometry={x:Math.round(mid-W/2),y:top,width:W,height:H};
if(first&&w.active){const below=workspace.stackingOrder.filter(x=>x!==w&&x.normalWindow&&!x.minimized).pop(); if(below)workspace.activeWindow=below;}} const out={ok:!!w};""")


class Accessibility:
    def __init__(self):
        import gi; gi.require_version("Atspi", "2.0")
        from gi.repository import Atspi
        self.A = Atspi; Atspi.init()
    def apps(self):
        # AT-SPI caches children and only refreshes them from a main loop, which this process does not run.
        from gi.repository import GLib
        ctx = GLib.MainContext.default()
        for _ in range(200):
            if not ctx.iteration(False): break
        d = self.A.get_desktop(0); d.clear_cache(); return [a for a in (d.get_child_at_index(i) for i in range(d.get_child_count())) if a]
    def tree(self, pid, limit=400):
        app = next((a for a in self.apps() if a.get_process_id() == pid), None)
        if not app: raise RuntimeError("This application does not expose an accessibility tree")
        out, stack = [], [(app, [], 0)]
        while stack and len(out) < limit:
            node, path, depth = stack.pop()
            if path:
                info = self.describe(node, path, depth)
                if info: out.append(info)
            if depth < 25:
                try: n = min(node.get_child_count(), 200)
                except Exception: n = 0
                for i in reversed(range(n)):
                    try: c = node.get_child_at_index(i)
                    except Exception: c = None
                    if c: stack.append((c, path + [i], depth + 1))
        return out
    def label(self, node):
        """The accessible name, or the text shown by displays and fields that have none. Password fields stay hidden."""
        name = node.get_name() or ""
        if not name and node.get_role() != self.A.Role.PASSWORD_TEXT and node.get_text_iface():
            name = self.A.Text.get_text(node, 0, min(self.A.Text.get_character_count(node), 200)) or ""
        return name[:200]
    def describe(self, node, path, depth):
        try:
            states = node.get_state_set()
            if not states.contains(self.A.StateType.SHOWING): return None
            name = self.label(node); act = node.get_action_iface(); acts = [act.get_action_name(i) for i in range(act.get_n_actions())] if act else []
            if node.get_editable_text_iface(): acts.append("set-text")
            if not name and not acts: return None
            e = node.get_extents(self.A.CoordType.SCREEN)
            return {"ref": ".".join(map(str, path)), "role": node.get_role_name(), "name": name, "x": e.x, "y": e.y, "width": e.width, "height": e.height, "actions": acts, "depth": depth}
        except Exception: return None
    def act(self, pid, ref, action, expect, text=None):
        node = next((a for a in self.apps() if a.get_process_id() == pid), None)
        for i in ref.split("."): node = node and node.get_child_at_index(int(i))
        if not node or self.label(node) != expect: raise RuntimeError("The control changed. Read the tree again")
        if action == "set-text":
            if not node.set_text_contents(text or ""): raise RuntimeError("The text was not accepted")
            return
        act = node.get_action_iface()
        for i in range(act.get_n_actions() if act else 0):
            if act.get_action_name(i) == action:
                if not act.do_action(i): raise RuntimeError("The control refused the action")
                return
        raise RuntimeError("Action not available: " + action)


PARTS = {"input": Uinput, "windows": KWin, "ax": Accessibility}
live = {}
def part(name):
    if name not in live: live[name] = PARTS[name]()
    return live[name]
def probe():
    out = {}
    for name in ("windows", "ax"):
        try: part(name); out[name] = None
        except Exception as e: out[name] = str(e) or type(e).__name__
    out["input"] = None if os.access("/dev/uinput", os.W_OK) else "No write access to /dev/uinput. See docs/computer-control.md"
    return out
OPS = {
    "probe": lambda m: probe(), "windows": lambda m: part("windows").windows(), "focus": lambda m: part("windows").focus(m["window"]), "pin": lambda m: part("windows").pin(m["pid"], m["title"], m["width"], m["height"]),
    "move": lambda m: part("input").move(m["fx"], m["fy"]), "click": lambda m: part("input").click(m["button"], m["count"]), "scroll": lambda m: part("input").scroll(m["dy"], m["dx"]),
    "type": lambda m: part("input").type(m["text"]), "key": lambda m: part("input").chord(m["combo"]),
    "tree": lambda m: part("ax").tree(m["pid"]), "act": lambda m: part("ax").act(m["pid"], m["ref"], m["action"], m["expect"], m.get("text")),
}
def main():
    for line in sys.stdin:
        m = json.loads(line)
        try: r = {"id": m["id"], "ok": OPS[m["op"]](m)}
        except Exception as e: r = {"id": m["id"], "error": str(e) or type(e).__name__}
        sys.stdout.write(json.dumps(r) + "\n"); sys.stdout.flush()
if __name__ == "__main__": main()

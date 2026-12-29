#!/usr/bin/env bash
# Tests computer control against KCalc inside a private, invisible KWin session.
# Pass widget-check.ts to test the floating assistant instead.
# It has its own D-Bus and its own runtime folder, so nothing here can reach your real desktop.
set -euo pipefail; cd "$(dirname "$0")/../.."
XDG_RUNTIME_DIR="$(mktemp -d /tmp/tufy-desktop.XXXXXX)"; export XDG_RUNTIME_DIR; chmod 700 "$XDG_RUNTIME_DIR"
trap 'rm -rf "$XDG_RUNTIME_DIR"' EXIT
export TUFY_VIRTUAL=1 QT_LINUX_ACCESSIBILITY_ALWAYS_ON=1; unset DISPLAY WAYLAND_DISPLAY DBUS_SESSION_BUS_ADDRESS AT_SPI_BUS_ADDRESS
cat > "$XDG_RUNTIME_DIR/session" <<IN
#!/usr/bin/env bash
gdbus call --session --dest org.a11y.Bus --object-path /org/a11y/bus --method org.a11y.Bus.GetAddress >/dev/null
for r in /usr/lib/at-spi2-registryd /usr/libexec/at-spi2-registryd; do [ -x "\$r" ] && { "\$r" & break; }; done
sleep 0.5; "$PWD/node_modules/.bin/tsx" "$PWD/tests/live/${1:-desktop-check.ts}"; code=\$?; kill \$(jobs -p) 2>/dev/null; exit \$code
IN
chmod +x "$XDG_RUNTIME_DIR/session"
timeout 55 dbus-run-session -- kwin_wayland --virtual --no-lockscreen --exit-with-session "$XDG_RUNTIME_DIR/session" 2>&1

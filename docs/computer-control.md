# Computer control

With **Allow everything**, agents may look at the screen, open applications, click and type. Use **Take the mouse** in the floating window to take over at any time. With **Ask me first**, the default, you have control at the start: agents can look after approval, can click and type only after you switch control to **Agents**, and need approval for each new application.

## Requirements

| Feature | KDE Plasma on Wayland | Other Wayland desktops | X11 |
|---|---|---|---|
| Screenshot | Spectacle | grim or gnome-screenshot | maim, ImageMagick, ffmpeg or Spectacle |
| Windows | KWin | Not supported | xdotool |
| Mouse, keyboard | `/dev/uinput` | Not supported | xdotool |
| App controls | AT-SPI | AT-SPI | AT-SPI |
| Recording | Not supported | Not supported | ffmpeg |

App controls and KWin need `python3` with PyGObject and the AT-SPI typelib. The Computer page shows what works on your machine and why something does not.

Input on Wayland needs write access to `/dev/uinput`. If it is missing, add your user to a group that owns the device:

```sh
echo 'KERNEL=="uinput", GROUP="input", MODE="0660"' | sudo tee /etc/udev/rules.d/80-uinput.rules
sudo usermod -aG input "$USER"   # then sign out and in
```

This lets every program you run create input devices, so only do it if you want computer control. Wayland typing assumes a US keyboard layout.

Many applications expose their controls only when accessibility is on. For Qt apps, set `QT_LINUX_ACCESSIBILITY_ALWAYS_ON=1`.

## Safeguards

- Every input names a target window. The window is raised and checked again just before the input. If it did not take focus, nothing is sent.
- Tufy's own windows are off limits, so an agent cannot approve its own requests.
- Desktop shortcuts such as Super or Ctrl+Alt combinations are refused.
- Typing into a terminal window needs approval for each text, in every mode.
- Password fields are not read.

## What has been tested

- **Wayland:** window listing, focus and app controls on KCalc in a private KWin session (`tests/live/desktop.sh`). Screenshots on a real Plasma desktop. Mouse and keyboard were checked at the device level: the kernel reported the right events. They have not been run against a real application.
- **X11:** window listing, focus, typing, keys, clicking, scrolling, screenshot and recording on Xvfb with Openbox (`tests/live/x11.sh`, needs Docker). Not tried on a full X11 desktop.
- **Safeguards:** automated tests with a simulated desktop.

# MoveYoSelf

Reminder cards ("10 flotari" every 30 minutes) in your browser, served from your own Windows PC.

## Setup (once per PC)

1. Double-click `MoveYoSelf.exe`.
2. If SmartScreen warns you (the file is not signed): **More info**, then **Run anyway**.
3. If Windows Firewall asks, allow **private networks**. Without this, phones cannot connect. It may need an admin. Your home network must also be set to **Private** in Windows (Settings > Network & Internet > your connection's properties); if it is set to Public, the private permission does not apply.
4. The page opens at <http://localhost:4747>. Save it as a bookmark.

The server now starts with Windows. Double-clicking the exe again just opens the page. Running a newer exe updates the installed one.

## On a phone or another PC

Connect to the same network and open one of the links at the bottom of the page. Prefer the link with the PC's name if it works, because the IP address can change. Otherwise, reserve the PC's IP in your router.

Tap the page once to allow sound.

## Notifications on the phone (ntfy)

To get a notification even when the page is closed, at home or away:

1. Install the free **ntfy** app (Google Play, F-Droid or the App Store). No account is needed.
2. On the phone, open MoveYoSelf, tap **Notificari pe telefon** at the top of the page and press **Activeaza pe acest telefon**. The phone gets its own random name: anyone who knows a name can read its messages.
3. Tap the name to copy it. In the ntfy app, press **+** and paste it as the topic (server: `ntfy.sh`).
4. Press **Trimite test**. The phone should get a notification within a few seconds.

Each phone does this once. **Dezactiveaza** on a phone stops only that phone. On the PC running the server, the panel lists your active names: **×** stops one, and **Dezactiveaza toate telefoanele mele** stops all of them. Unsubscribing inside the ntfy app does not tell MoveYoSelf, and clearing a phone's browser data makes it forget its name, so remove names you no longer use from this list. The phone's browser remembers its name, so activating again reuses the same ntfy subscription. To keep a name you already subscribed to, type it in the field before pressing **Activeaza**.

The PC sends the notifications, so it must be awake and connected to the internet. Tapping a notification opens the app if the phone is on the home network.

## Users in a household

- The first time a device opens the page, it asks for your name. The browser remembers it, so you are not asked again until its cookies are deleted.
- Each person sees only their own cards and gets only their own reminders, on their own phones.
- Typing the same name on another device, or after deleting cookies, opens the same cards. Case, spaces and accents don't matter ("Mama" = "mamă"), so there are never two users with the same name.
- There is no password: anyone who types your name sees your cards. Use it on a home network and do not forward the port on your router.
- **Schimba**, next to your name, switches user on that device.
- The Windows notification on the PC is only for the user last logged in from a browser on that PC.
- Cards and phones from before users existed go to the first person who logs in after the update.
- Each address (`localhost`, the PC's name, its IP) asks for the name once.

## Good to know

- The crayon on a card edits it. A new frequency counts from the last reminder: 30 changed to 45 minutes after a 10:30 reminder gives 11:15.
- Drag the dots in a card's corner to reorder the cards. The order is saved and shared by all your devices; new cards go on top.
- The PC must be awake. Reminders missed during sleep are dropped and do not count as skips.
- A reminder lights up its card until someone presses **Hell Yeah**. Each further reminder before that adds a skip, and each press removes one. The button stays until nothing is left. **Hell Nah**, under it, also removes one when you can't do the activity, but does not count as a Hell Yeah.
- The Windows notification appears only on the PC running the server. Other devices beep only while the page is open; for phones, set up ntfy (above).
- Focus Assist / Do Not Disturb can hide notifications.
- Cards are stored in `%LOCALAPPDATA%\MoveYoSelf\data.json`. Copy that file to back them up. Problems are logged in `app.log` beside it.

## Stop and uninstall

Press Win+R and run:

```
"%LOCALAPPDATA%\MoveYoSelf\MoveYoSelf.exe" --uninstall
```

This stops the server and removes it from startup. Your cards stay in `%LOCALAPPDATA%\MoveYoSelf`; delete that folder to remove everything.

## Development (Node 22)

```
npm install
npm start       # http://localhost:4747, data in ./data.json
npm test
npm run build   # dist/MoveYoSelf.exe
```

`PORT` and `DATA_DIR` environment variables override the defaults.

# MoveYoSelf

Reminder cards for the habits you want to build, in your browser, served from your own Windows PC.

## Setup (on the PC that will be the server)

1. Double-click `MoveYoSelf.exe`.
2. If SmartScreen warns you (the file is not signed): **More info**, then **Run anyway**.
3. If Windows Firewall asks, allow **private networks**. Without this, phones cannot connect. Your home network must also be set to **Private** in Windows (Settings > Network & Internet > your connection's properties); if it is set to Public, the private permission does not apply.
4. The page opens at <http://localhost:4747>. If it doesn't open by itself, copy that link into a new browser tab. Save it as a bookmark.

The server now starts with Windows. Double-clicking the exe again just opens the page.
To stop it, open Task Manager, find "MoveYoSelf" in the Processes tab and end the process.

## On a phone or another PC

Connect to the same network as the server PC and open one of the links at the bottom of the page. Prefer the link with the PC's name, because the IP address can change.

## Notifications on the phone (ntfy) (optional)

To get a notification even when the page is closed, at home or away:

1. Install the free **ntfy** app (Google Play or the App Store). No account is needed.
2. On the phone, open MoveYoSelf, tap **Notificari pe telefon** at the top of the page and press **Activeaza pe acest telefon**. The phone gets its own random name: anyone using the app who knows a name can read its messages.
3. Tap the name to copy it. In the ntfy app, press **+** and paste it as the topic (server: `ntfy.sh`).
4. Press **Trimite test**. The phone should get a notification.

Each phone does this once. **Dezactiveaza** on a phone stops only that phone. Pressing **Activeaza** again later reuses the same ntfy name, so there is nothing to redo in the ntfy app. On the PC running the server, the panel lists your active names: **×** stops one, and **Dezactiveaza toate telefoanele mele** stops all of them. Unsubscribing inside the ntfy app does not tell MoveYoSelf, which keeps sending to that name. It does no harm, but it's good practice to remove names you no longer use from this list.

The PC sends the notifications and ntfy only passes them on, so the PC must be on with the server running.

## Users in a household

- The first time a device opens the page, it asks for your name. The browser remembers it, so you are not asked again.
- Each person sees only their own cards and gets only their own reminders, on their own phones.
- Typing the same name on another device opens the same cards. Case and accents don't matter ("Mama" = "mamă").
- There is no password: anyone on the network who types your name sees your cards.
- **Schimba**, next to your name, logs you out on that device and asks for a name again.

## Good to know

- The pencil on a card edits it. A new frequency counts from the last reminder, not from the moment you edit it.
- You can reorder the cards. The order is saved and shared by all devices logged in with your name.
- Reminders that would have fired while the server PC was off do not count as skips.
- A reminder lights up its card until someone presses **Hell Yeah**. If the card is still lit when the next reminder comes, it shows how many skips you have collected. **Hell Nah** removes a skip without counting as a completion in that day's statistics.
- Focus Assist / Do Not Disturb can hide notifications on that device.
- All data from all devices is stored on the server PC in `%LOCALAPPDATA%\MoveYoSelf\data.json`. To move the server to another PC without losing anything, copy this data to the new PC.

## Stop and uninstall

Press Win+R and run:

```
"%LOCALAPPDATA%\MoveYoSelf\MoveYoSelf.exe" --uninstall
```

This stops and uninstalls the server. Your data stays in `%LOCALAPPDATA%\MoveYoSelf`; delete that folder to remove everything, since nothing is kept anywhere else.

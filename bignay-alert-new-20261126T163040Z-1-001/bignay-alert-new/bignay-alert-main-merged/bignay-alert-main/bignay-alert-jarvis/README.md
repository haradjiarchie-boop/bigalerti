# Bignay Alert

Bignay Alert is one role-based app. Residents and responders get phone-friendly screens; administrators get the desktop command center.

## Run locally

Use Node.js 22 or newer and configure `MONGODB_URI` in the project-root `.env` file
(or `bignay-alert-jarvis/.env`). The Jarvis server stores application records in the
`bignay_alert.jarvis_state` MongoDB collection by default (`MONGODB_DATABASE` and
`MONGODB_STATE_COLLECTION` can override it); session cookies are kept in memory and must
be renewed after a server restart.

Install dependencies:

```powershell
npm install
npm --prefix frontend ci
```

Start the app:

```powershell
npm run dev
```

Open `http://localhost:3000`. Sign in with a resident or responder account to see their interface, or an administrator account to open the dashboard.

To test on a phone, connect it to the same Wi-Fi as this computer and open `http://<computer-LAN-IP>:3000` (for example, `http://192.168.1.20:3000`). Windows Firewall may need to allow the connection.

Residents can enable browser notifications by selecting the notification preference in
Profile and saving. The browser asks for permission; in-app alerts continue to work if
browser notifications are unavailable or denied.

## PWA and iOS

The Angular app is installable with a web manifest and service worker. Reports submitted
without connectivity are stored in IndexedDB and synchronized automatically on return.

Web Push is not generally available from a normal iOS Safari tab. Add the app to the iOS
Home Screen first (iOS 16.4 or newer), then enable notifications from the installed PWA.

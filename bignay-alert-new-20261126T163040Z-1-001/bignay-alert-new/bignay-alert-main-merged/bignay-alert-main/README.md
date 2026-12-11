# Bignay Alert

Bignay Alert is an emergency incident application for Barangay Bignay residents and an
role-based web dashboard for responders and administrators.

The project contains:

- `bignay-alert-main/` Django REST backend
- `frontend/` Angular web frontend
- `bignay-alert-jarvis/` Node.js server and Angular dashboard/frontend

This README is based on the supplied **Main Functions and Features** guide.

## Prerequisites

- Python 3.14 or another Python version supported by the packages in `requirements.txt`
- Node.js 22 or newer
- npm
- MongoDB or a MongoDB Atlas connection
- A modern desktop or mobile browser

## Backend setup

From the project root:

```powershell
python -m venv .venv
.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
python -m pip install -r requirements.txt
Copy-Item .env.example .env
```

Edit `.env` and set a real Django secret key and MongoDB URI:

```dotenv
DJANGO_SECRET_KEY=replace-with-a-long-random-secret-key
MONGODB_URI=mongodb://127.0.0.1:27017/bignay_alert
```

For MongoDB Atlas, use the Atlas connection string from the cluster and keep credentials out
of source control.

Run Django checks and migrations:

```powershell
python manage.py check
python manage.py migrate
python manage.py createsuperuser
python manage.py runserver
```

The API is available at `http://127.0.0.1:8000/`. Django admin is available at
`http://127.0.0.1:8000/admin/`.

## Frontend setup

The Angular frontend runs separately:

```powershell
cd frontend
npm install
npm start
```

Open `http://localhost:4200/`.

The Jarvis Node.js application can also be run from the project root:

```powershell
cd bignay-alert-jarvis
npm install
npm run dev
```

`npm run dev` builds the Jarvis Angular frontend and starts the Node.js server. Open
`http://localhost:3000/`. To test a resident or responder screen on a phone, use the computer
LAN IP and ensure Windows Firewall permits the connection.

## Automated test commands

### Django system check

```powershell
$env:DJANGO_SECRET_KEY='test-readme-secret'
$env:MONGODB_URI='mongodb://127.0.0.1:27017/bignay_alert'
python manage.py check
```

### Django tests

```powershell
$env:DJANGO_SECRET_KEY='test-readme-secret'
$env:MONGODB_URI='mongodb://127.0.0.1:27017/bignay_alert'
python manage.py test apps
```

The test suite currently covers registration, login/logout, profiles, role permissions,
incident submission and status changes, responder management, announcements, and activity
logs.

### Main Angular frontend

```powershell
cd frontend
npm run build
npm test -- --watch=false
```

### Jarvis Angular frontend

```powershell
cd bignay-alert-jarvis\frontend
npm run build
npm test -- --watch=false
```

### Jarvis server

```powershell
cd bignay-alert-jarvis
npm run lint
npm run build
npm start
```

## Manual feature test guide

Use separate resident, responder, and administrator accounts for role tests. Record the account
role, browser/device, date, test data, and result for every feature.

### Resident functions

| Test | Steps | Expected result |
|---|---|---|
| Registration | Register with a unique username, password, contact number, address, and valid ID data. | Account is created with the RESIDENT role; required-field and duplicate-data errors are shown when invalid. |
| Login/logout | Log in with a valid resident account, refresh, then log out. | Session is retained while logged in and removed after logout. |
| Profile | Open and update the resident profile. | Updated contact/address data is saved and activity is recorded. |
| SOS/panic | Press SOS with location permission enabled. | Alert includes the resident, timestamp, incident type, and GPS coordinates and appears to authorized staff. |
| Incident report | Select an incident type, enter a description, attach a photo, and pin/capture the location. | Report receives an ID and timestamp and is submitted with a valid initial status. |
| Status tracking | Submit a report, then view it as it is verified, assigned, or completed. | Only the resident's own reports are shown and status changes are visible. |
| Notifications | Trigger an alert or announcement for the resident's area. | An alert is received in the UI or notification channel without showing unrelated-area alerts. |
| Hotlines | Open the emergency hotline directory. | Entries are displayed and phone links open the configured phone action. |
| Evacuation centers | Open the center list/map. | Center entries, location markers, and details are available. |
| I'm Safe | Submit a safety check-in during an active alert. | Resident's safe status is recorded and made visible to authorized staff. |

### Administrator functions

| Test | Steps | Expected result |
|---|---|---|
| Role login | Sign in with resident, responder, and administrator accounts. | Each role receives only the dashboard/actions permitted for that role. |
| Live incident dashboard/map | Open the dashboard and submit or update an incident. | Live feed/map updates and the incident is associated with valid location/status data. |
| Verify/reject | Review pending reports and verify or reject an incident. | Status and activity log update; rejection requires the configured reason/validation. |
| Responder assignment | Assign an available responder and dispatch it to an incident. | Assignment is saved and responder/incident status changes consistently. |
| Incident status | Move an incident through received, verified, assigned, responding, resolved, or cancelled states. | Only valid transitions are allowed and timestamps/history are retained. |
| Resident messaging | Open a resident conversation and send a message, then reply as the resident. | Two-way messages retain sender, recipient, timestamp, and message order. |
| Announcements | Create, update, and deactivate a resident announcement and safety tip. | Announcement appears only for the selected audience and active state. |
| Resident management | Search, view, and update resident accounts. | Accounts are protected and only authorized staff can edit or deactivate them. |
| Evacuation/hotline management | Add, edit, and remove entries. | Changes appear in resident-facing lists and invalid required fields are rejected. |
| Incident history | Search/filter/export incident history. | Filters and report data match stored records; exports open correctly and contain no unrelated users. |
| Staff and roles | Add staff or change an authorized staff member's role. | Role changes affect permissions immediately and are logged. |

### Shared system functions

- Authentication and role enforcement
- GPS capture and coordinate validation
- Incident ID, timestamp, description, photo, and location validation
- Area-based alert broadcasting
- Incident status tracking and history
- Real-time dashboard/app synchronization
- Database durability and backup/restore
- Password/privacy protections and unauthorized-access attempts
- Announcement feed visibility and expiry

## Test status

Verified in this workspace:

- Django system check: **passed**
- Django app tests: **48 passed, 0 failed**
- Main Angular unit tests: **2 passed, 0 failed**
- Main Angular production build: **passed**
- Jarvis Angular unit tests: **1 passed, 0 failed**
- Jarvis Angular production build: **passed**
- Jarvis server syntax lint (`server.js`, `server/data.js`, and `server/persistence.js`): **passed**
- Jarvis staff API integration (admin login, list/create/update/deactivate, disabled-account login): **passed**
- Jarvis MongoDB persistence reload using a temporary validation collection: **passed**; the collection was removed after testing

Not verifiable without external credentials or devices:
- Browser notification delivery with a real browser permission grant
- Real mobile GPS/location permission
- Camera/photo attachment on a physical device
- Area broadcasting across separate live devices
- Real-time WebSocket behavior across separate clients
- Browser-to-device evacuation map behavior
- Export download behavior in a live browser

## Troubleshooting

### `MONGODB_URI is missing from the environment variables`

Create `.env` in the project root or export `MONGODB_URI` in the PowerShell session.

### MongoDB connection refused

Start local MongoDB or replace `MONGODB_URI` with a valid Atlas URI. The database user must
have read/write access.

### Angular reports missing packages

Run `npm install` in the frontend directory before `npm start`, `npm run build`, or `npm test`.

### Django test database or migration errors

Verify the URI, database permissions, installed requirements, and that no stale process is
holding the test database. Delete only local test artifacts and keep production data untouched.

### CORS or 401/403 API errors

Confirm the frontend origin is allowed, cookies/CSRF settings are used consistently, and the
signed-in account has the required role.

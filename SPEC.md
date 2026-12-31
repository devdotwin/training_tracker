# Workday & Compliance Team Training Tracker — Complete Specification (Version 1)

## 1. Project Goal & Context
Build a scalable, maintainable full-stack web application to replace an existing Power Apps + SharePoint Training Tracker that has outgrown SharePoint's 5,000-item list view threshold (already 6,000+ records and growing each fiscal year).

- **Data policy:** Synthetic/generic sample data only (realistic Workday & Ethics/Compliance training names, generic teams, generic employee names/EIDs).
- **Explicit V1 exclusion:** Do **not** include CSV export in Version 1.
- **Target Cloud/DevOps Portfolio Stack:**
  - **Frontend:** React (Vite)
  - **Backend API:** Node.js (Express)
  - **Database:** PostgreSQL (foreign keys, unique constraints, composite indexes, fast server-side sorting & paging for 10,000+ records)
  - **Automated Verification Service:** Python (OCR for PNG/JPG + PDF text extraction)
  - **File Storage:** Private S3-compatible bucket via pluggable storage adapter (local private storage adapter for local dev without AWS keys; private S3 adapter for production) with 5-minute expiring signed view links
  - **Local Orchestration:** Docker Compose ready

---

## 2. Screens & Version 1 Features

### 2.1 Login & Access Control
- Designed for Microsoft SSO (Entra ID) auto-login, with a clean **dev role/user switcher** during early development offering `Admin` and `Employee` test accounts.
- Header displays the signed-in user's **Name**, **Job Title**, and **Team** on the right.
- **Two roles (`admin` and `employee`):**
  - `admin` — sees ALL teams and ALL employees; has full access to Dashboard & Training Tracker, assigning trainings, updating status/remarks and uploading evidence for anyone, Manage Trainings (Catalog), Manage Resources (Employees), Manage Teams, All Certifications gallery, reviewing evidence flagged by the Python checker, and viewing the full Audit Log.
  - `employee` — sees ONLY their own records; can view "My Trainings", update status, completion date, and remarks on their own assignments, upload evidence for their own assignments, and open external training links. Cannot see other employees or access any Admin screen or Admin API route (403 Forbidden).

### 2.2 Employee View — "My Trainings" (Card Grid)
- **Collapsible filter bar:**
  - `Training Name` search input
  - `Training Category` dropdown (standardized 8 categories across the entire app: `Ethics and Compliance`, `Gen AI Level1`, `Gen AI Level2`, `Gen AI`, `Information Security`, `Core Capability`, `Workday`, `BANKING Focused`)
  - `Training Status` checkboxes (`Not Started`, `In Progress`, `Completed`, `Not Applicable` — default: `Not Started` + `In Progress` checked)
  - `Clear Filter` button
- **Card grid** displaying each assigned training:
  - Category tag
  - Attachment / evidence status icon
  - Training title
  - Due date
  - Clickable status button (opens modal to update status, pick completion date, add remarks, and upload evidence)
  - `Go to training page >` external link

### 2.3 Training Tracker (Admin Main Table View)
- Search + filters for **Fiscal Year**, **Team**, **Training**, and **Status**.
- Server-side sorting and paging designed to stay fast with 10,000+ records.
- Filters, sort order, and page are synced to the URL so any filtered view can be shared.
- Business rules:
  - Block duplicate assignments (same employee + same training).
  - Statuses: `Not Started`, `In Progress`, `Completed`, `Not Applicable`.
  - Completion date is required whenever status is `Completed`.
  - Support free-text remarks on assignments.

### 2.4 Admin Management Tabs (Admin Only)
1. **Manage Trainings (Catalog):**
   - Split layout: list of trainings on the left (title, due date, category badge, FY badge such as `FY27`) and a Details form on the right with these exact fields in order: `TrainingName*`, `Category*`, `Priority` (optional), `DueDate*`, `FY`, `TrainingLink*`, plus `Cancel`, `Save` (disabled until all required fields are valid), and `Archive`.
   - Enforce unique training name per fiscal year.
2. **Manage Resources (Employees):**
   - Search by Resource Name, Filter by Team, `+ New`, `Save Changes`, `Reset`.
   - "Add New Resource" modal with these exact fields in order: `FullName*` (placeholder: `"Enter a Name or Email Address"`), `Resource EID*` (unique, placeholder: `"Enter Resource EID"`), `Team` (searchable dropdown of active/non-archived teams, placeholder: `"Find items"`), `ResourceStatus*` (`Active` / `Inactive`, default `Active`, placeholder: `"Find items"`), plus `Cancel` and `Save`.
   - Table with Role (`admin` / `employee`), `Resource Name`, unique `Resource EID`, unique `Email`, `Team` dropdown, and `Employment Status` Active/Inactive toggle.
3. **Manage Teams:**
   - Split layout: table on the left (`Team`, `Manager/Lead`, `Team Name Description`, active member `Count`) and Add/Edit/Archive form on the right (`Team*`, `Manager/Lead`, `Team Name Description`).
   - Seeded active corporate teams: `AS&D`, `Baker`, `FinCrime`, `Gen AI`, `JoinBiz`, `NAB - CFM`, `NAB - CM`, `NAB - CPMO`, `NAB - Hex`, `NAB - IO`, `NAB - SAS`, `NAB - Trade`, `P&C`, `Run`, `Scrum`, `Splunk`, `Testing`.
   - Archived teams stay in history but are hidden from active dropdowns.
4. **All Certifications / Evidence Gallery:**
   - Filter by Certification/Training, showing a card gallery of uploaded certificates with Employee Name, Training/Certification Name, Date, Verification Status badge, and secure 5-minute expiring preview link.

### 2.5 Evidence Upload + Automated Python Verification Checker
- Upload certificates or screenshots (`PNG`, `JPG`, or `PDF`, up to `5 MB`) to private storage with 5-minute expiring secure view links.
- When an employee or admin uploads evidence and picks a completion date, trigger the **Python verification service** (OCR for images + PDF text extraction) that:
  1. Checks whether extracted text matches the assigned **training name** (normalized/fuzzy matching so minor spacing/casing differences pass).
  2. Checks if any **date** is found on the image/PDF, and if found, verifies it matches the **user-picked completion date**.
  3. **Auto-update behavior:**
     - **Pass:** Automatically updates the assignment status to `Completed` in the Admin view, stores verified completion date and check result, and logs `system:python-verifier` in the Audit Log.
     - **Fail / Unreadable:** Flags the submission for **Manual Admin Review** and records the exact mismatch reason.

### 2.6 Dashboard (Admin Only)
- Totals and completion % by status (`Completed`, `In Progress`, `Not Started`, `Not Applicable`).
- Breakdowns by **Team** and **Fiscal Year**.

### 2.7 Audit Log (Admin Only)
- Every create, update, archive, and automated Python verification update logs:
  - Actor (signed-in user or `system:python-verifier`)
  - Timestamp
  - Target entity/record
  - Before and after values

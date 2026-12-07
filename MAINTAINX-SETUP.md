# MaintainX setup for reliable maintenance reporting

For whoever administers MaintainX. The reports can only show what work orders record. When this was written
(2026-12-07) finished orders carried no logged time, nearly every estimate was exactly one hour, and the priority
field was almost always blank.

## Do these, in this order

- [ ] **1. Require time when an order is completed.** Turn on **Time Tracking Module** and **Time Tracking Required**.
  *Settings → Features → Work Orders → Set Preferences → Work Order tab → Time and Cost Tracking* (Administrator;
  listed for Premium and Enterprise plans). It is the only source of real hours per kind of work.
- [ ] **2. Require a category and a location.** Set **Categories** and **Location** to **Required**.
  *Same screen → Customize Work Order Form → Required Fields.*
- [ ] **3. Pick one way to write categories:** `Department - Type Standard` / `Urgent`, **or**
  `Department - Type - LEVEL 2`. Departments: M, IT, V. Write down what each level means. Before renaming old
  categories, check on a test category what happens to past orders.
- [ ] **4. Schedule preventive work as work orders.** A template with Template Type **Preventive** and
  **Add recurrence**. *Library → Work Orders → + New Work Order Template → Settings tab → Due Date Settings*
  (web; Administrator; Premium and Enterprise).
- [ ] **5. Give orders a due date** by urgency. Agree the targets first, then require **Due Date**. This makes an
  on-time rate possible; the reports do not show one yet.
- [ ] **6. Find where the one-hour estimate comes from** and remove or correct it. Optional: the calculator already
  ignores a repeated default.

## Ask technicians to

- Enter the hands-on time actually spent, not a round guess (the mobile app has **Start Timer**).
- Close the order the day the work is finished.
- Put it on hold, not open, when waiting for parts or a vendor.
- On a parent order, log time on its sub-orders.

## Before you switch things on

- A required field also applies when an order is **updated**: older open orders may need it filled in before they can
  be closed. Tell the team first.
- Forced time entry invites "1 hour" on everything. Spot-check weekly.
- Leave **Priority** optional. If urgency is to live there instead of in category names, the calculator needs a change first.

## Check that it worked (Data quality screen, after six weeks)

| Check | Aim for (proposed) |
|---|---|
| Done with no logged time | Under 20% of orders completed since step 1 (compare a 30-day pull) |
| No category, No location | Under 5% |
| Category not written "Dept - Type" | Zero |
| Workload: orders with hours / share measured | 90% / 60% or more. A kind of work needs 5 finished orders with time |

Once preventive work is in MaintainX, set "Preventive hours a month not in MaintainX" on the Workload screen back to 0.

Menu paths are from MaintainX help pages read on 2026-12-07
([work order settings](https://help.getmaintainx.com/work-order-settings),
[templates](https://help.getmaintainx.com/create-a-work-order-template),
[form fields](https://help.getmaintainx.com/work-order-form-fields)). They have not been tried in this account.

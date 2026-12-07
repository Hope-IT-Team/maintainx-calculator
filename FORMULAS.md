# The algorithm: every formula, level by level

Checked against the code on 2026-12-07. Times are Pacific. "Opened" never includes cancelled or skipped orders.
Numbers in [brackets] are settings you can change on the matching screen.

## Level 1: the whole operation (Overview)

```
Completion rate      = opened in period that are Done now ÷ opened in period
Closed within 7 days = opened ≥7 days ago and Done within 7 days ÷ opened ≥7 days ago   (needs 20+ orders)
7-day change         = that share for orders opened 5 to 1 weeks ago − share for the 12 weeks before
Open now             = status Open or In progress (any age)          On hold is counted apart
Open and old         = Open now and created more than [30] days ago
Typical days to close= median(completed date − created date), orders completed in the period
```

## Level 2: departments, types of work, sites

Each row gets: Opened, Completion rate, Open, Open and old, Days to close. Then three warning signs:

```
A  Opened ≥ 10  and  Completion rate < [85%]
B  Open ≥ 5     and  Old ÷ Open ≥ [25%]            (old = more than [30] days)
C  Closed ≥ 10  and  Days to close ≥ 3  and  Days to close ≥ [2] × the overall median

Status = 2 or 3 signs → Needs help      1 sign → Watch      none → Keeping up
Order  = most signs, then most old orders, then most open
```

## Level 3: what shows up most, and priority

```
Department, type, level  = read from the category name  ("M - Plumbing - LEVEL 2" → Maintenance, Plumbing, Level 2)
Share of work            = type's Opened ÷ all Opened
Priority row             = the Level 1 figures for each level (Urgent, Level 1, Level 2, Standard, Not stated)
                           MaintainX priority HIGH counts as Urgent when the category names no level
```

## Level 4: hiring index (one score per full month)

Counts one department [Maintenance]. `S` = orders submitted that month, `C` = completed that month,
`B` = orders still open at month end, `D` = median days to close that month, `N` = staff [your number].

```
Good months        = months where C ÷ S ≥ 95%      (if fewer than 3, all months are used)
Sustainable (P)    = median over good months of  C ÷ N          [or set it yourself]
Normal days (D0)   = median over good months of  D

1 completion       = C ÷ S                          weight 30%    0 if ≥100%   50 if ≥90%    else 100
2 backlog growth   = (B − B last month) ÷ B last month   25%     0 if ≤0%     50 if ≤10%    else 100
3 time             = D ÷ D0                                 20%     0 if ≤110%   50 if ≤130%   else 100
4 workload         = (S ÷ N) ÷ P                            15%     0 if ≤100%   50 if ≤115%   else 100
5 volume growth    = last 3 months S ÷ previous 3 − 1       10%     0 if <5%     50 if ≤15%    else 100

Hiring index = Σ (score × weight) ÷ Σ weights that could be computed

0–24 maintain · 25–49 monitor · 50–69 assess · 70–84 hire if sustained · 85–100 priority assessment
Trigger = index ≥ [70] for [3] months in a row
```

Optional effort weights (each order counts as): major 3; HVAC 2.5; plumbing, electrical 2; doors, locks, hardware,
appliances, painting, drywall, cosmetic 1.5; other 1.

## Level 5: staff needed and forecast

```
Demand (d)        = average S over the last 3 full months
Extra backlog (E) = Open now (not on hold) − median month-end B        (never below 0)
Staff needed now  = (d + E ÷ [6 months]) ÷ P
Hires             = round up (Staff needed) − N                         (never below 0)

Month k ahead     = d × (1 + growth × k ÷ 12) + [new sites] × orders per site
                    + E ÷ clearing months   (while k is within them)
Staff needed (k)  = Month k ÷ P
growth            = [yours], else from a straight line through monthly S: slope × 12 ÷ average, only if p < 0.05, else 0
orders per site   = small / typical / large = your 25th / 50th / 85th percentile site, per month
```

## Level 5b: technicians needed from hours of work (Workload screen)

```
Orders a month     = average of the last 3 full months, per kind of work, for the counted department
Hours per order    = [typed: measured or estimate], else median logged time (5+ finished orders), else not set
Hours on orders    = Σ (orders a month × hours per order)
Work a month       = Hours on orders × (1 − [contractor %]) + [preventive h] + [turns × h per turn] + [on-call h]
One technician     = ([paid 2080] − [time off 304]) × (1 − [travel 10%] − [other 16%]) ÷ 12   = 109.5 h by default
Technicians needed = Work a month ÷ One technician            shown only when 90%+ of orders have hours
Range              = hours on orders 25% lower and higher
Unit cross-check   = units ÷ 50  and  units ÷ 100             (conventions, not standards)
```

The figure is labelled a **draft** while under 60% of orders use measured hours, or while no preventive, room-turn
or on-call time has been added.

## Level 6: trends (regression on weekly totals)

Full weeks only; start-up weeks under half the typical volume are dropped; needs 12+ weeks and a complete pull.

```
Model A (volume)   : orders opened   = a + b × week number
Model B (pace)     : orders completed = a + b × orders opened that week
Model C (slowdown) : % closed within 7 days = a + b × orders opened that week

b  = Σ(x − x̄)(y − ȳ) ÷ Σ(x − x̄)²            a = ȳ − b x̄
R² = 1 − Σ residual² ÷ Σ(y − ȳ)²
95% range of b     = b ± t(n−2) × s ÷ √Σ(x − x̄)²        s = √(Σ residual² ÷ (n−2))
p                  = two-sided Student t test of b = 0     (answer is stated only when p < 0.05)
Durbin-Watson      = Σ(e_t − e_t−1)² ÷ Σ e²                (caution shown below 1.3 or above 2.7)
Forecast week      = a + b × x0 ± t(n−2) × s × √(1 + 1/n + (x0 − x̄)² ÷ Σ(x − x̄)²)      [4, 8 or 13 weeks]
```

## Level 7: data quality

Each check counts the orders that fail it. Control totals: rows received − repeats − unreadable = orders analysed,
and opened in period = done + open + on hold + cancelled.

## Only when labor time is logged

```
Hours per order  = logged time, else its estimate, else the typical logged time for its category
Default estimate = one value on 90%+ of estimates → ignored
Used only if 30%+ of orders have hours
Capacity         = N × 173.33 × [productive 65%]
Utilization      = month's demand hours ÷ Capacity
Staff by hours   = (avg demand hours, last 3 months + backlog hours ÷ 3) ÷ (173.33 × productive × [target 85%])
```

## Before quoting the history-based staff number

**With "sustainable" learned from history, your staff count does not change the index.** It cancels out of indicator 4,
and "staff needed" is your number multiplied by (demand ÷ what the team usually completes). It measures **pressure**,
not how many people the work requires. For a headcount from the work itself, use Level 5b.

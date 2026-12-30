---
title: Day plan
description: How «My day» lays tasks out in time, takes calendar meetings into account and shows overload
---

# Day plan

«My day» → **Plan my day**: the day's tasks are laid out in your working hours around the meetings from your calendar. **As a list** brings the usual list back; the choice is remembered.

The plan covers all your tasks, not only those of the open space: a person has one day.

## 1. Which tasks are planned

- you are an assignee, the task is neither done nor cancelled;
- its due date (`dueDate`) is today or earlier (overdue), or the task is pinned to today (start date and time).

## 2. How the day is laid out

1. The window is the working hours from the plan settings (09:00–18:00 by default). Today the plan starts at the current time rounded up to 5 minutes: if a task took longer or a new urgent one came in, the rest moves on the next refresh.
2. Calendar meetings are busy. All-day, cancelled and «free» events take no time.
3. Pinned tasks stay at their time.
4. The rest go in order: overdue, priority (urgent → low, none last), due time, your manual order. Each takes the earliest free time; a long task may be split around meetings into pieces of at least 15 minutes.
5. The duration is the task estimate (the Time tracking module). Without one the default estimate from the settings is used (60 minutes), marked «≈ default» in the plan.
6. The capacity comes from the Workload module: hours a week / 5. Set in several spaces — the smaller one. Not set — the day is limited by the working hours only.

The plan is rebuilt after each of your task changes (once it reaches the server), every 5 minutes and with «Rebuild the plan».

## 3. Drag and pin

Drag a block to another time — the task is pinned there (15-minute step), the rest is rebuilt around it. From the keyboard: focus a block and press ↑/↓ to move it by 15 minutes. The pin button pins a block where it is or unpins it.

A pin is the task's start date and time: they show in the task, in the Calendar view and on every device. Unpinning clears the start time only.

## 4. Overload

When tasks do not fit in the working hours or the daily capacity, a warning above the plan lists them with the reason («no free time» / «over the daily capacity»). For each: «For tomorrow» (due tomorrow) or «Clear due date»; «All for tomorrow» moves every task that did not fit.

## 5. Calendar

Plan settings (the gear) → «Calendar (ICS link)». Use the secret iCal address:

- Google Calendar: calendar settings → «Integrate calendar» → «Secret address in iCal format»;
- Outlook: «Shared calendars» → «Publish a calendar» → the ICS link;
- Yandex Calendar, Nextcloud and other CalDAV servers — the ICS export or subscription link.

`https://`, `http://` and `webcal://` links are accepted. The link is kept on the server and never shown back — only that a calendar is connected and its host. The server fetches the calendar at most every 5 minutes; internal network addresses are refused (as for webhooks; `WEBHOOKS_ALLOW_HOSTS` allows them). If the calendar does not load, the plan is built without meetings and shows a warning.

Recurring meetings: daily, weekly (by weekday), monthly and yearly rules with an interval, an end date and a count, exceptions and moved occurrences.

Plan blocks are not exported to an external calendar: the subscription is read-only.

## 6. MCP and REST

- `get_day_plan {date?}` — `GET /api/v1/me/day-plan` — the day plan: `blocks` (time, task, `estimated`, `pinned`), `busy` (meetings), `overflow` (does not fit, `reason`), planned, free and capacity minutes;
- `get_day_plan_prefs` / `set_day_plan_prefs {workStart?, workEnd?, defaultMinutes?, icsUrl?}` — `GET|PUT /api/v1/me/day-plan/prefs`.

Pin a task with `update_task {startDate, startTime}`, move it with `update_task {dueDate}`.

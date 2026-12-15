# Explaining text removed (2026-12-15)

Owner direction: a title says what a section is. No sentence under it explaining what it is for. Applies to page titles and card titles. Help and What's new are left as they were.

## Rule
1. Titles do the explaining.
2. Text stays only when it is (a) a warning or consequence the user cannot see otherwise, (b) a limit beside its field, (c) a fact from the data (company, date range, count), or (d) an empty state with the next action, in one short line.
3. If a word is unclear, rename it or use a tooltip. Do not add a paragraph.

## What changed
- 50 static page subtitles removed (kept only "Not a GRA filing." on Insights and "Times are Ghana time." on Attendance). Dynamic subtitles keep the company, date range or unit and lose the sentence of explanation.
- About 40 card and section intros removed or cut to the one fact worth keeping (Group, Org, People and access, Profile, Integrations, Procurement policy, Settings, Leave settings, Recruitment).
- About 36 stat tile captions that restated the label removed ("Active departments", "Next 60 days", "Past due date").
- Long empty states and attachment hints shortened.
- Kept on purpose: restricted-record warnings, 12-hour sign-in note, file size limits, confirm dialog bodies, field helper hints and the examples under inputs.

## Checked
- Type check clean; 32 web tests pass; build succeeds.
- Layout check on 82 pages at 1280 and 375: empty reports.
- Not done: dialog descriptions in Finance and HR were only partly trimmed; field helper hints under inputs (about 100) were left alone; light theme not viewed.

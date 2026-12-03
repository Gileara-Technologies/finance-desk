# Showing Centra's roles on a company website

For whoever looks after a company's website. Once this is set up, HR publishes and closes roles in
Centra, and the website's careers page updates without anyone touching the website again.

## What to add

On the careers page, where the list of jobs should appear, add these two lines (HR can copy them,
filled in for the company, from **Centra HR → Recruitment → On the companies' websites**):

```html
<div data-centra-careers="COMPANY-ID"></div>
<script src="https://centra.gileara.org/careers/embed.js" async></script>
```

`COMPANY-ID` is the company's ID in Centra, as shown on that card.

Most site builders and CMSs take this as an "HTML", "custom code" or "embed" block. Then remove the
jobs that were posted by hand, so the same role doesn't show twice.

## What visitors see

- The company's open roles: title, type, location, closing date and a short summary.
- "View and apply" opens the full advert (what the job involves, what's needed, how to apply) and an
  application form: name, email, phone, CV (PDF or Word .docx, up to 5 MB) and an optional note.
- On sending, the application and CV go straight into Centra, and the applicant gets an email
  acknowledgement.

## Styling

It uses the page's own fonts and colours, with a light border around each role. Everything has
`centra-` class names, so the site's stylesheet can restyle it. For example:

```css
.centra-careers .centra-role { border-color: #ddd; }
.centra-careers .centra-button { background: #your-brand-colour; }
```

Centra's own rules are deliberately weak, so any rule on the site wins.

## Good to know

- Nothing on the website signs in to Centra, and Centra holds no password for the website.
- The script only ever shows Centra's text as text, so nothing in an advert can run on the site.
- If a site can't take custom code, link to Centra's own page for the company instead:
  `https://centra.gileara.org/careers/COMPANY-ID`.
- Applications are limited per connection to stop floods, and a hidden field catches most robots.

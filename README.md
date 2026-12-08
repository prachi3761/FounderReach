
# FounderReach

**AI-powered founder outreach for people looking to work at Indian startups.**

Upload your CV, discover relevant founders, review personalised email drafts and track your outreach — all in one workspace.

live server:https://founder-reach-beta.vercel.app/
bakend live server:
## pics


| Landing Page | Sign Up |
|---|---|
| ![Landing Page](pics/landing-page.png) | ![Sign Up](pics/signup.png) |

| Upload CV | Founder Recommendations |
|---|---|
| ![Upload CV](pics/.upload-cv.png) | ![Founder Recommendations](pics/founder-recommendations.png) |

| Founder Profile | Email Drafts |
|---|---|
| ![Founder Profile](pics/founder-profile.png) | ![Email Drafts](pics/directmail.png) |

### Outreach Tracker

![Outreach Tracker](pics/outreach-tracker.png)

## Features

- **CV Parsing:** Extracts education, experience, skills and interests.
- **Founder Matching:** Ranks relevant founders based on profile compatibility.
- **Founder Profiles:** View founder backgrounds and company details.
- **AI Email Drafting:** Generate and edit personalised outreach emails.
- **Outreach Tracking:** Track drafts, reviews, test sends and follow-ups.
- **Hiring Checks:** Checks supported public job-board feeds.
- **Gemini AI:** Optional AI-powered CV extraction, reranking and drafting.

## Tech Stack

React · Vite · TypeScript · Node.js · Express · SQLite · Google Gemini AI

## Getting Started

**1. Install dependencies**
```bash
npm install
```

**2. Start the backend**
```bash
npm run server
```

**3. Start the frontend in another terminal**
```bash
npm run dev
```

Open the local URL printed by Vite.

## Email Safety

FounderReach only sends test emails to the user's own saved email address. Real founders are never emailed. Without SMTP configuration, emails are saved as dry runs.

## Run Tests

```bash
npm test
npm run build
```

## Assignment Workflow

1. Upload your CV and build your profile.
2. Discover relevant startup founders.
3. Explore founder profiles.
4. Generate and edit personalised emails.
5. Track outreach activity.

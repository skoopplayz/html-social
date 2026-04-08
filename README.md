# SocialApp — Bare HTML Social Media App

A fully functional social media app with no CSS styling, deployable to Vercel.

## Features
- Register / Login / Logout
- Create, view, delete posts (with optional image URL)
- Like / Unlike posts
- Comment on posts, delete your own comments
- Follow / Unfollow users
- User profiles
- Explore page (search users, browse all posts)
- Notifications (likes, comments, follows, messages)
- Direct messages between users
- Edit your bio and avatar

## Project Structure
```
/
├── api/
│   └── index.js       # Express backend (all API routes)
├── public/
│   └── index.html     # Single-page frontend (bare HTML + vanilla JS)
├── package.json
├── vercel.json        # Vercel deployment config
└── README.md
```

## Local Development

```bash
npm install
npm run dev
# Open http://localhost:3000
```

## Deploy to Vercel

1. Install Vercel CLI: `npm i -g vercel`
2. Run: `vercel`
3. Follow prompts

Or connect your GitHub repo to Vercel at vercel.com for automatic deploys.

### Environment Variables
Set in Vercel dashboard or `.env`:
```
JWT_SECRET=your-long-random-secret-here
```

## Important Notes

**Storage**: This app uses in-memory storage. Data resets on every deploy/restart.
For persistent storage on Vercel, replace the `db` object in `api/index.js` with:
- **Vercel KV** (Redis) — good for this use case
- **PlanetScale** (MySQL) or **Neon** (Postgres) — for relational data
- **MongoDB Atlas** — document store

The API is fully structured to make this swap straightforward — all DB reads/writes are in `api/index.js`.

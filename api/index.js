const express = require("express");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const cookieParser = require("cookie-parser");
const { v4: uuidv4 } = require("uuid");
const path = require("path");
const fs = require("fs");

const app = express();
const JWT_SECRET = process.env.JWT_SECRET || "change-this-secret-in-production";

// ---------- In-memory store (replace with a real DB in production) ----------
// On Vercel, filesystem is ephemeral; for persistence use Vercel KV / PlanetScale etc.
const db = {
  users: [],       // { id, username, email, passwordHash, bio, avatar, createdAt, followers:[], following:[] }
  posts: [],       // { id, userId, content, imageUrl, likes:[], createdAt }
  comments: [],    // { id, postId, userId, content, createdAt }
  notifications: [],// { id, userId, fromUserId, type, postId, read, createdAt }
  messages: [],    // { id, fromId, toId, content, createdAt }
};

// ---------- Middleware ----------
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());
app.use(express.static(path.join(__dirname, "../public")));

// Auth middleware
function auth(req, res, next) {
  const token = req.cookies.token || req.headers["authorization"]?.split(" ")[1];
  if (!token) return res.status(401).json({ error: "Not authenticated" });
  try {
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch {
    res.status(401).json({ error: "Invalid token" });
  }
}

// ---------- AUTH ----------
app.post("/api/register", async (req, res) => {
  const { username, email, password } = req.body;
  if (!username || !email || !password)
    return res.status(400).json({ error: "All fields required" });
  if (db.users.find((u) => u.email === email))
    return res.status(400).json({ error: "Email already registered" });
  if (db.users.find((u) => u.username === username))
    return res.status(400).json({ error: "Username taken" });

  const passwordHash = await bcrypt.hash(password, 10);
  const user = {
    id: uuidv4(),
    username,
    email,
    passwordHash,
    bio: "",
    avatar: "",
    createdAt: new Date().toISOString(),
    followers: [],
    following: [],
  };
  db.users.push(user);
  const token = jwt.sign({ id: user.id, username: user.username }, JWT_SECRET, { expiresIn: "7d" });
  res.cookie("token", token, { httpOnly: true, maxAge: 7 * 24 * 60 * 60 * 1000 });
  res.json({ ok: true, user: safeUser(user) });
});

app.post("/api/login", async (req, res) => {
  const { email, password } = req.body;
  const user = db.users.find((u) => u.email === email);
  if (!user) return res.status(400).json({ error: "Invalid credentials" });
  const ok = await bcrypt.compare(password, user.passwordHash);
  if (!ok) return res.status(400).json({ error: "Invalid credentials" });
  const token = jwt.sign({ id: user.id, username: user.username }, JWT_SECRET, { expiresIn: "7d" });
  res.cookie("token", token, { httpOnly: true, maxAge: 7 * 24 * 60 * 60 * 1000 });
  res.json({ ok: true, user: safeUser(user) });
});

app.post("/api/logout", (req, res) => {
  res.clearCookie("token");
  res.json({ ok: true });
});

app.get("/api/me", auth, (req, res) => {
  const user = db.users.find((u) => u.id === req.user.id);
  if (!user) return res.status(404).json({ error: "User not found" });
  res.json({ user: safeUser(user) });
});

// ---------- USERS ----------
app.get("/api/users", auth, (req, res) => {
  const { q } = req.query;
  let users = db.users.filter((u) => u.id !== req.user.id);
  if (q) users = users.filter((u) => u.username.toLowerCase().includes(q.toLowerCase()));
  res.json({ users: users.map(safeUser) });
});

app.get("/api/users/:id", auth, (req, res) => {
  const user = db.users.find((u) => u.id === req.params.id);
  if (!user) return res.status(404).json({ error: "User not found" });
  res.json({ user: safeUser(user) });
});

app.put("/api/me", auth, (req, res) => {
  const user = db.users.find((u) => u.id === req.user.id);
  if (!user) return res.status(404).json({ error: "Not found" });
  const { bio, avatar } = req.body;
  if (bio !== undefined) user.bio = bio;
  if (avatar !== undefined) user.avatar = avatar;
  res.json({ user: safeUser(user) });
});

app.post("/api/users/:id/follow", auth, (req, res) => {
  const target = db.users.find((u) => u.id === req.params.id);
  const me = db.users.find((u) => u.id === req.user.id);
  if (!target || !me) return res.status(404).json({ error: "User not found" });
  if (target.id === me.id) return res.status(400).json({ error: "Cannot follow yourself" });

  const alreadyFollowing = me.following.includes(target.id);
  if (alreadyFollowing) {
    me.following = me.following.filter((id) => id !== target.id);
    target.followers = target.followers.filter((id) => id !== me.id);
  } else {
    me.following.push(target.id);
    target.followers.push(me.id);
    notify(target.id, me.id, "follow", null);
  }
  res.json({ following: !alreadyFollowing });
});

// ---------- POSTS ----------
app.get("/api/posts", auth, (req, res) => {
  const { userId, feed } = req.query;
  const me = db.users.find((u) => u.id === req.user.id);
  let posts = [...db.posts];

  if (feed === "1") {
    // Feed: own posts + following
    const ids = [me.id, ...me.following];
    posts = posts.filter((p) => ids.includes(p.userId));
  } else if (userId) {
    posts = posts.filter((p) => p.userId === userId);
  }

  posts.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  const enriched = posts.map((p) => enrichPost(p, req.user.id));
  res.json({ posts: enriched });
});

app.post("/api/posts", auth, (req, res) => {
  const { content, imageUrl } = req.body;
  if (!content && !imageUrl) return res.status(400).json({ error: "Post cannot be empty" });
  const post = {
    id: uuidv4(),
    userId: req.user.id,
    content: content || "",
    imageUrl: imageUrl || "",
    likes: [],
    createdAt: new Date().toISOString(),
  };
  db.posts.unshift(post);
  res.json({ post: enrichPost(post, req.user.id) });
});

app.delete("/api/posts/:id", auth, (req, res) => {
  const idx = db.posts.findIndex((p) => p.id === req.params.id && p.userId === req.user.id);
  if (idx === -1) return res.status(404).json({ error: "Not found or not yours" });
  db.posts.splice(idx, 1);
  db.comments = db.comments.filter((c) => c.postId !== req.params.id);
  res.json({ ok: true });
});

app.post("/api/posts/:id/like", auth, (req, res) => {
  const post = db.posts.find((p) => p.id === req.params.id);
  if (!post) return res.status(404).json({ error: "Post not found" });
  const liked = post.likes.includes(req.user.id);
  if (liked) {
    post.likes = post.likes.filter((id) => id !== req.user.id);
  } else {
    post.likes.push(req.user.id);
    if (post.userId !== req.user.id) notify(post.userId, req.user.id, "like", post.id);
  }
  res.json({ liked: !liked, count: post.likes.length });
});

// ---------- COMMENTS ----------
app.get("/api/posts/:id/comments", auth, (req, res) => {
  const comments = db.comments
    .filter((c) => c.postId === req.params.id)
    .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt))
    .map((c) => {
      const user = db.users.find((u) => u.id === c.userId);
      return { ...c, username: user?.username || "deleted" };
    });
  res.json({ comments });
});

app.post("/api/posts/:id/comments", auth, (req, res) => {
  const { content } = req.body;
  if (!content) return res.status(400).json({ error: "Comment cannot be empty" });
  const post = db.posts.find((p) => p.id === req.params.id);
  if (!post) return res.status(404).json({ error: "Post not found" });
  const comment = {
    id: uuidv4(),
    postId: req.params.id,
    userId: req.user.id,
    content,
    createdAt: new Date().toISOString(),
  };
  db.comments.push(comment);
  if (post.userId !== req.user.id) notify(post.userId, req.user.id, "comment", post.id);
  const user = db.users.find((u) => u.id === req.user.id);
  res.json({ comment: { ...comment, username: user.username } });
});

app.delete("/api/comments/:id", auth, (req, res) => {
  const idx = db.comments.findIndex((c) => c.id === req.params.id && c.userId === req.user.id);
  if (idx === -1) return res.status(404).json({ error: "Not found" });
  db.comments.splice(idx, 1);
  res.json({ ok: true });
});

// ---------- NOTIFICATIONS ----------
app.get("/api/notifications", auth, (req, res) => {
  const notifs = db.notifications
    .filter((n) => n.userId === req.user.id)
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
    .slice(0, 50)
    .map((n) => {
      const from = db.users.find((u) => u.id === n.fromUserId);
      return { ...n, fromUsername: from?.username || "someone" };
    });
  res.json({ notifications: notifs });
});

app.post("/api/notifications/read", auth, (req, res) => {
  db.notifications
    .filter((n) => n.userId === req.user.id)
    .forEach((n) => (n.read = true));
  res.json({ ok: true });
});

// ---------- MESSAGES ----------
app.get("/api/messages/conversations", auth, (req, res) => {
  const myId = req.user.id;
  const partnersSet = new Set();
  db.messages.forEach((m) => {
    if (m.fromId === myId) partnersSet.add(m.toId);
    if (m.toId === myId) partnersSet.add(m.fromId);
  });
  const conversations = [...partnersSet].map((pid) => {
    const partner = db.users.find((u) => u.id === pid);
    const msgs = db.messages
      .filter((m) => (m.fromId === myId && m.toId === pid) || (m.fromId === pid && m.toId === myId))
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    return { partnerId: pid, partnerUsername: partner?.username || "deleted", lastMessage: msgs[0] };
  });
  res.json({ conversations });
});

app.get("/api/messages/:userId", auth, (req, res) => {
  const myId = req.user.id;
  const otherId = req.params.userId;
  const msgs = db.messages
    .filter((m) => (m.fromId === myId && m.toId === otherId) || (m.fromId === otherId && m.toId === myId))
    .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
  res.json({ messages: msgs });
});

app.post("/api/messages/:userId", auth, (req, res) => {
  const { content } = req.body;
  if (!content) return res.status(400).json({ error: "Message cannot be empty" });
  const to = db.users.find((u) => u.id === req.params.userId);
  if (!to) return res.status(404).json({ error: "User not found" });
  const msg = {
    id: uuidv4(),
    fromId: req.user.id,
    toId: req.params.userId,
    content,
    createdAt: new Date().toISOString(),
  };
  db.messages.push(msg);
  notify(req.params.userId, req.user.id, "message", null);
  res.json({ message: msg });
});

// ---------- HELPERS ----------
function safeUser(u) {
  return {
    id: u.id,
    username: u.username,
    email: u.email,
    bio: u.bio,
    avatar: u.avatar,
    createdAt: u.createdAt,
    followers: u.followers,
    following: u.following,
  };
}

function enrichPost(post, viewerId) {
  const user = db.users.find((u) => u.id === post.userId);
  const commentCount = db.comments.filter((c) => c.postId === post.id).length;
  return {
    ...post,
    username: user?.username || "deleted",
    likeCount: post.likes.length,
    liked: post.likes.includes(viewerId),
    commentCount,
  };
}

function notify(userId, fromUserId, type, postId) {
  db.notifications.push({
    id: uuidv4(),
    userId,
    fromUserId,
    type,
    postId,
    read: false,
    createdAt: new Date().toISOString(),
  });
}

// Serve frontend for any non-API route
app.get("*", (req, res) => {
  res.sendFile(path.join(__dirname, "../public/index.html"));
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Server running on port ${PORT}`));

module.exports = app;

export function simpleAuth(req, res, next) {
  const pass = process.env.APP_PASSWORD;
  if (!pass) return next(); // no lock if not set
  const provided = req.headers["x-app-password"] || req.query.key;
  if (provided === pass) return next();
  return res.status(401).json({ error: "unauthorized" });
}

function parseCsvList(value, transform = (item) => item) {
  if (!value || typeof value !== 'string') return new Set();
  return new Set(
    value
      .split(',')
      .map((item) => transform(item.trim().toLowerCase()))
      .filter(Boolean)
  );
}

function getAllowlist() {
  const allowedEmails = parseCsvList(process.env.ALLOWED_EMAILS);
  const allowedDomains = parseCsvList(process.env.ALLOWED_DOMAINS, (domain) =>
    domain.replace(/^@/, '')
  );

  return { allowedEmails, allowedDomains };
}

function isAllowlistConfigured() {
  const { allowedEmails, allowedDomains } = getAllowlist();
  return allowedEmails.size > 0 || allowedDomains.size > 0;
}

function isEmailAllowed(rawEmail) {
  if (!rawEmail || typeof rawEmail !== 'string') return false;

  const email = rawEmail.trim().toLowerCase();
  const atIndex = email.lastIndexOf('@');
  if (atIndex <= 0 || atIndex === email.length - 1) return false;

  const { allowedEmails, allowedDomains } = getAllowlist();
  // Fail-closed: si no hay lista configurada, se niega el acceso por defecto
  if (allowedEmails.size === 0 && allowedDomains.size === 0) return false;

  if (allowedEmails.has(email)) return true;

  const domain = email.slice(atIndex + 1);
  return allowedDomains.has(domain);
}

module.exports = {
  getAllowlist,
  isAllowlistConfigured,
  isEmailAllowed,
};

export const DEFAULT_ANOMALY_REVIEWER_EMAIL = "zithaworkflow@gmail.com";
export const DEFAULT_ANOMALY_REVIEWER_EMAILS = [
  DEFAULT_ANOMALY_REVIEWER_EMAIL,
  "spaceflightworkflow@gmail.com",
  "starhyperlinkworkflow@gmail.com",
];

export function getAnomalyReviewerEmails() {
  const configuredEmails = process.env.ANOMALY_REVIEWER_EMAILS
    ?.split(",")
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean);
  if (configuredEmails?.length) return [...new Set(configuredEmails)];

  const configuredPrimaryEmail = process.env.ANOMALY_REVIEWER_EMAIL?.trim().toLowerCase();
  return configuredPrimaryEmail
    ? [configuredPrimaryEmail, DEFAULT_ANOMALY_REVIEWER_EMAILS[1]]
    : DEFAULT_ANOMALY_REVIEWER_EMAILS;
}

export function isAnomalyReviewer(
  email: string | null | undefined,
  emailVerified = false,
) {
  return emailVerified &&
    Boolean(email && getAnomalyReviewerEmails().includes(email.trim().toLowerCase()));
}

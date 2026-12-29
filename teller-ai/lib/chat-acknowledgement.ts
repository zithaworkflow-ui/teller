const SHORT_AFFIRMATIVE_REPLY =
  /^(?:(?:yes|yeah|yep|sure)(?:[, ]+please)?|please(?: do)?|go ahead|do (?:it|that)|that works|sounds good|approved|confirm(?:ed)?|proceed|continue|done|okay|ok|let['’]s do it)[.! ]*$/i;

export function isShortAffirmativeReply(message: string) {
  return SHORT_AFFIRMATIVE_REPLY.test(message);
}

export function isStandaloneAcknowledgement(
  message: string,
  previousAssistantMessage?: string,
) {
  return isShortAffirmativeReply(message) && !previousAssistantMessage;
}

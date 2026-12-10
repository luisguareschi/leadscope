/** One WhatsApp send in a bot turn: a text bubble or a public knowledge file. */
export type OutboundStep<TFile> =
  { kind: "text"; body: string } | { kind: "file"; file: TFile };

/** A `?` inside a link (a query string) does not make a bubble a question. */
function hasQuestion(text: string): boolean {
  return /[¿?]/.test(
    text.replace(/https?:\/\/[^\s]*?(?=[?!.,;:)"'\]>]*(?:\s|$))/gi, ""),
  );
}

/**
 * The reply bubble a turn's files follow. When a turn of several bubbles ends on a question, the
 * files go before that question, so the lead gets the attachment right after the answer and the
 * turn still ends on what the assistant asked. Otherwise they go after the last bubble.
 */
export function sentFilesAfterReplyIndex(replies: readonly string[]): number {
  if (replies.length >= 2 && hasQuestion(replies.at(-1)!))
    return replies.length - 2;
  return Math.max(0, replies.length - 1);
}

/** The order a turn's bubbles and files go out on WhatsApp (and show in Probar asistente). */
export function orderOutboundSteps<TFile>(
  replies: readonly string[],
  files: readonly TFile[],
): OutboundStep<TFile>[] {
  const fileSteps = files.map((file) => ({ kind: "file" as const, file }));
  if (replies.length === 0) return fileSteps;
  const anchor = sentFilesAfterReplyIndex(replies);
  return replies.flatMap((body, index): OutboundStep<TFile>[] => [
    { kind: "text", body },
    ...(index === anchor ? fileSteps : []),
  ]);
}

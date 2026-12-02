/**
 * The short form of a lesson title, for tight spots such as the cert page's Continue button: the part before the
 * first colon ("Cluster architecture: who does what in a Kubernetes cluster" becomes "Cluster architecture").
 * A title with no colon stays whole.
 */
export function shortLessonTitle(title: string): string {
  const head = title.split(": ")[0]!.trim();
  return head.length > 0 ? head : title;
}

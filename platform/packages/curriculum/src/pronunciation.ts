/**
 * The narrator's pronunciation lexicon: how lesson videos should *say* Kubernetes and Linux terms that text to
 * speech reads wrong. Only the audio changes. Captions, the written lesson and the script in the editor keep the
 * real word ("etcd"), while the narrator (Kokoro) and the browser's fallback voice are given the spoken form
 * ("et-see-dee").
 *
 * The narrator's phonemizer (espeak-ng) is the reference: each respelling below was checked against its phonemes,
 * for example "etcd" alone comes out as "etkd" and "kubectl" as "kube-bectl". `spokenText` runs before the narration
 * hash is taken (lesson-media.ts), so changing an entry re-narrates exactly the sentences it affects.
 *
 * Adding a term: put the longer, more specific pattern first (etcdctl before etcd), keep the respelling plain
 * English words or letters separated by spaces, and add a case to test/pronunciation.test.ts.
 */

type Replacement = string | ((match: string, ...groups: string[]) => string);

interface Entry {
  /** What is written. Matched as a whole word unless the pattern says otherwise. */
  pattern: RegExp;
  /** What the narrator says. */
  say: Replacement;
}

/** A plural "s" kept on the spoken form: "kubelets" -> "kube lets". */
const plural = (say: string) => (m: string) => say + (/s$/i.test(m) && !/s$/i.test(say) ? "s" : "");

/** A whole-word pattern. A hyphen may follow ("etcd-1"), but not precede, so "--kubeconfig" flags are left alone. */
const w = (word: string, flags = "g") => new RegExp(`(?<![\\w-])${word}(?!\\w)`, flags);

export const PRONUNCIATIONS: readonly Entry[] = [
  // etcd and its tools ("etcd" alone is read as "etkd").
  { pattern: w("etcdctl", "gi"), say: "et-see-dee control" },
  { pattern: w("etcdutl", "gi"), say: "et-see-dee util" },
  { pattern: w("etcd('s)?", "gi"), say: (_m, s) => `et-see-dee${s ?? ""}` },

  // Kubernetes binaries and components.
  { pattern: w("kubectl", "gi"), say: "kube control" },
  { pattern: w("kubectx", "gi"), say: "kube C T X" },
  { pattern: w("kubens", "gi"), say: "kube N S" },
  { pattern: w("kubeadm", "gi"), say: "kube admin" },
  { pattern: w("kubelet(s)?('s)?", "gi"), say: (_m, s, p) => `kube let${s ?? ""}${p ?? ""}` },
  { pattern: w("kube-apiserver", "gi"), say: "kube API server" },
  { pattern: w("kubeconfigs?", "gi"), say: plural("kube config") },
  { pattern: w("k8s", "gi"), say: "Kubernetes" },
  { pattern: w("k3s", "gi"), say: "K three S" },
  { pattern: w("cAdvisor", "gi"), say: "C advisor" },

  // Container runtimes and their tools.
  { pattern: w("crictl", "gi"), say: "C R I control" },
  { pattern: w("nerdctl", "gi"), say: "nerd control" },
  { pattern: w("ctr"), say: "C T R" },
  { pattern: w("cri-dockerd", "gi"), say: "C R I docker D" },
  { pattern: w("CRI-O", "gi"), say: "cry oh" },
  { pattern: w("containerd('s)?", "gi"), say: (_m, s) => `container D${s ?? ""}` },
  { pattern: w("dockerd"), say: "docker D" },
  { pattern: w("runc", "gi"), say: "run C" },

  // Linux tools.
  { pattern: w("systemctl", "gi"), say: "system control" },
  { pattern: w("journalctl", "gi"), say: "journal control" },
  { pattern: w("systemd", "gi"), say: "system D" },
  { pattern: w("nginx", "gi"), say: "engine X" },
  { pattern: w("cgroups?", "gi"), say: plural("C group") },
  { pattern: w("iptables"), say: "I P tables" },
  { pattern: w("nftables"), say: "N F tables" },
  { pattern: w("IPVS"), say: "I P V S" },

  // Acronyms said letter by letter (espeak reads some of them as words: "CRI" as "cry", "PSI" as "sigh").
  { pattern: w("CRIs?"), say: plural("C R I") },
  { pattern: w("CNIs?"), say: plural("C N I") },
  { pattern: w("CSIs?"), say: plural("C S I") },
  { pattern: w("CRDs?"), say: plural("C R D") },
  { pattern: w("CAs?"), say: plural("C A") },
  { pattern: w("PSI"), say: "P S I" },
  { pattern: w("CKAD"), say: "CKA D" },
  { pattern: w("CKS"), say: "C K S" },
  { pattern: w("KCNA"), say: "K C N A" },
  { pattern: w("KCSA"), say: "K C S A" },
  { pattern: w("PLEG"), say: "pleg" },

  // Health endpoints: /readyz is "ready Z", not "readies".
  { pattern: /\/?\b(ready|live|health)z\b/g, say: (_m, word) => `${word} Z` },

  // Units and abbreviations.
  { pattern: w("gibibytes?", "gi"), say: (m) => `gibby byte${/s$/i.test(m) ? "s" : ""}` },
  { pattern: w("mebibytes?", "gi"), say: (m) => `mebby byte${/s$/i.test(m) ? "s" : ""}` },
  { pattern: /(?<![\w-])vs\.?(?=\s)/g, say: "versus" },

  // Four digit port numbers and years read in pairs, the way people say them: 2379 is "twenty-three seventy-nine",
  // not "two thousand three hundred seventy-nine". Round hundreds (1000, 2000) and "2005" style stay as they are.
  { pattern: /(?<![\w.:/=-])([1-9]\d)([1-9]\d)(?![\w:/-]|\.\d)/g, say: (_m, a, b) => `${a} ${b}` },
];

/** The words the narrator should say for `text` (one sentence or more). Text without lexicon terms comes back unchanged. */
export function spokenText(text: string): string {
  let out = text;
  for (const { pattern, say } of PRONUNCIATIONS) {
    pattern.lastIndex = 0;
    out = out.replace(pattern, say as (substring: string, ...args: string[]) => string);
  }
  return out;
}

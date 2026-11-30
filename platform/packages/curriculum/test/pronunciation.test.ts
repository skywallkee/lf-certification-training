import { describe, expect, it } from "vitest";
import { narrationHash, spokenText } from "../src/index.ts";

describe("pronunciation lexicon", () => {
  it.each([
    ["Back up etcd with etcdctl, and restore it with etcdutl.", "Back up et-see-dee with et-see-dee control, and restore it with et-see-dee util."],
    ["etcd's data lives on etcd-1.", "et-see-dee's data lives on et-see-dee-1."],
    ["Run kubectl on a kubeadm cluster.", "Run kube control on a kube admin cluster."],
    ["The kubelet talks to kubelets; the kubelet's config.", "The kube let talks to kube lets; the kube let's config."],
    ["kube-apiserver reads the kubeconfig.", "kube API server reads the kube config."],
    ["Kubectx switches context and kubens switches namespace.", "kube C T X switches context and kube N S switches namespace."],
    ["crictl talks to containerd, which calls runc.", "C R I control talks to container D, which calls run C."],
    ["CRI-O and cri-dockerd implement the CRI.", "cry oh and C R I docker D implement the C R I."],
    ["systemd starts it; ask systemctl and journalctl.", "system D starts it; ask system control and journal control."],
    ["iptables or IPVS mode.", "I P tables or I P V S mode."],
    ["The PSI Secure Browser, then CKAD and CKS.", "The P S I Secure Browser, then CKA D and C K S."],
    ["Ask /readyz and livez.", "Ask ready Z and live Z."],
    ["The cluster CA signs it.", "The cluster C A signs it."],
    ["Docker vs. containerd", "Docker versus container D"],
    ["The kubelet reads them through cAdvisor.", "The kube let reads them through C advisor."],
  ])("says %s", (written, said) => {
    expect(spokenText(written)).toBe(said);
  });

  it("reads four digit ports and years in pairs, but leaves other numbers alone", () => {
    expect(spokenText("Clients use port 2379 and peers 2380.")).toBe("Clients use port 23 79 and peers 23 80.");
    expect(spokenText("In 2016, and on 6443.")).toBe("In 20 16, and on 64 43.");
    for (const same of ["1000 Pods", "In 2005 it", "range 30000 to 32767", "v1.2379", "10.96.0.1", "port 80", "--port=6443", "1500 characters"]) {
      expect(spokenText(same)).toBe(same);
    }
  });

  it("leaves ordinary text and flags alone", () => {
    for (const same of ["Kubernetes runs Pods.", "Use --kubeconfig to pick a file.", "A ReplicaSet keeps three replicas.", "The capital city."]) {
      expect(spokenText(same)).toBe(same);
    }
  });

  it("hashes the spoken form, so a lexicon change re-narrates only what it changes", () => {
    expect(narrationHash("af_heart", 1, "Use etcd.")).toBe(narrationHash("af_heart", 1, "Use et-see-dee."));
    expect(narrationHash("af_heart", 1, "Use etcd.")).not.toBe(narrationHash("af_heart", 1, "Use Pods."));
  });
});

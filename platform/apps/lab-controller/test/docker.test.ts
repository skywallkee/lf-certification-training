import { describe, expect, it } from "vitest";
import { METRICS_SERVER_IMAGE, TRAEFIK_IMAGE } from "../src/config.ts";
import { k3sDisabledAddons, qualifiedImage } from "../src/provider/docker.ts";

describe("qualifiedImage", () => {
  it("names images the way containerd lists them", () => {
    expect(qualifiedImage("nginx:1.27")).toBe("docker.io/library/nginx:1.27");
    expect(qualifiedImage("busybox")).toBe("docker.io/library/busybox:latest");
    expect(qualifiedImage("rancher/mirrored-pause:3.10.2")).toBe("docker.io/rancher/mirrored-pause:3.10.2");
    expect(qualifiedImage("registry.k8s.io/pause:3.10")).toBe("registry.k8s.io/pause:3.10");
    expect(qualifiedImage("localhost:5000/app")).toBe("localhost:5000/app:latest");
  });
});

describe("k3sDisabledAddons", () => {
  it("starts clusters without metrics-server unless the lab lists its image", () => {
    expect(k3sDisabledAddons(["nginx:1.29-alpine"])).toEqual(["traefik", "metrics-server"]);
    expect(k3sDisabledAddons(["nginx:1.29-alpine", METRICS_SERVER_IMAGE])).toEqual(["traefik"]);
  });

  it("starts clusters without Traefik unless the lab lists its image", () => {
    expect(k3sDisabledAddons(["nginx:1.29-alpine", TRAEFIK_IMAGE])).toEqual(["metrics-server"]);
    expect(k3sDisabledAddons([TRAEFIK_IMAGE, METRICS_SERVER_IMAGE])).toEqual([]);
  });
});

import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "FULLOFCLOUDS // MAGI ASTRO",
    short_name: "MAGI ASTRO",
    description: "天象战術観測網 · 观星条件与暗夜选址分析",
    start_url: "/",
    display: "fullscreen",
    display_override: ["fullscreen", "standalone"],
    orientation: "landscape",
    background_color: "#060405",
    theme_color: "#060405",
  };
}

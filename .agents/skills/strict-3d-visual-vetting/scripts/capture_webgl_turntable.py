#!/usr/bin/env python3
"""
Reusable Headless Chrome SwiftShader WebGL Multi-Angle & HUD Verification Capture Template.
"""
import json
import os
import sys
from playwright.sync_api import sync_playwright


def capture_shots(url: str, out_dir: str, setup_js: str, shots: list[dict]) -> list[str]:
    os.makedirs(out_dir, exist_ok=True)
    errors: list[str] = []

    with sync_playwright() as p:
        browser = p.chromium.launch(
            executable_path="/usr/bin/google-chrome",
            headless=True,
            args=[
                "--use-gl=angle",
                "--use-angle=swiftshader",
                "--enable-webgl",
                "--ignore-gpu-blocklist",
                "--no-sandbox",
            ],
        )
        page = browser.new_page(viewport={"width": 1600, "height": 960, "device_scale_factor": 1})
        page.on("console", lambda m: errors.append(f"{m.type}: {m.text}") if m.type in ("error", "warning") else None)
        page.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))

        page.goto(url, wait_until="domcontentloaded", timeout=90000)
        page.wait_for_function("() => Boolean(window.__APP_READY__ || window.__ANCHORWORKS__)", timeout=90000)
        if setup_js.strip():
            page.evaluate(setup_js)

        for shot in shots:
            if "viewport" in shot:
                page.set_viewport_size(shot["viewport"])
            if "evalJs" in shot:
                page.evaluate(shot["evalJs"])
            page.screenshot(path=os.path.join(out_dir, shot["filename"]), animations="disabled", timeout=60000)

        browser.close()
    return errors


if __name__ == "__main__":
    out = sys.argv[1] if len(sys.argv) > 1 else "./vet_renders"
    target_url = sys.argv[2] if len(sys.argv) > 2 else "http://localhost:5173/?capture=1&autostart=1"
    errs = capture_shots(target_url, out, "", [{"filename": "01_default_view.png"}])
    print(json.dumps({"outDir": out, "errors": errs}, indent=2))

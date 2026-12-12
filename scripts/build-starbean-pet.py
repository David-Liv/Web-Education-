#!/usr/bin/env python3
"""
Deterministic Starbean mascot package builder & validator (pet.json v2 + HD WebP strips + palette skins).

Inspired by OpenAI Codex Pets (`pet.json` single source of truth + strict dimension/frame validation
+ hold-frame timelines + pinned ground baselines) combined with region-isolated cel-shaded skin palettes.

Usage:
  python scripts/build-starbean-pet.py           # Build multi-frame WebP strips, 3 palette skin packs & pet.json
  python scripts/build-starbean-pet.py --verify  # Validate pet.json parity, WebP dimensions & zero prop color-cast
"""

from __future__ import annotations

import argparse
import json
import math
import shutil
import sys
from collections import deque
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
HD_DIR = ROOT / "assets" / "starbean-hd" / "transparent"
PUBLIC_MASCOT_DIR = ROOT / "public" / "mascot" / "starbean"
DATA_MASCOT_DIR = ROOT / "data" / "mascot" / "starbean"

SS = 4  # 4x supersampling for crisp anti-aliased outlines
INK_RGBA = (24, 32, 28, 255)
INK_RGB = np.array([24.0, 32.0, 28.0], dtype=np.float32)

# Official cel-shaded palettes matching STARBEAN_PALETTES in src/mascot-visual.ts
SKIN_PALETTES: dict[str, dict[str, tuple[int, int, int]]] = {
    "coral": {
        "shadow": (181, 59, 36),      # #B53B24
        "body": (232, 93, 63),        # #E85D3F
        "highlight": (245, 147, 123), # #F5937B
    },
    "emerald": {
        "shadow": (23, 110, 79),      # #176E4F
        "body": (40, 168, 123),       # #28A87B
        "highlight": (99, 207, 168),  # #63CFA8
    },
    "cobalt": {
        "shadow": (34, 71, 163),      # #2247A3
        "body": (59, 111, 224),       # #3B6FE0
        "highlight": (121, 161, 245), # #79A1F5
    },
}


def dilate_bool(mask: np.ndarray, radius: int) -> np.ndarray:
    """Fast pure-NumPy square morphological dilation on a 2D boolean mask."""
    if radius <= 0:
        return mask.copy()
    padded = np.pad(mask, radius, mode="constant", constant_values=False)
    h, w = mask.shape
    out = np.zeros_like(mask, dtype=bool)
    for dy in range(-radius, radius + 1):
        for dx in range(-radius, radius + 1):
            out |= padded[radius + dy : radius + dy + h, radius + dx : radius + dx + w]
    return out


def extract_components(rgba: np.ndarray, alpha_thresh: int = 16) -> list[tuple[int, tuple[int, int, int, int], np.ndarray]]:
    """Finds 8-connected components in an RGBA array and assigns all fringe alpha pixels to nearest component."""
    alpha = rgba[:, :, 3] > alpha_thresh
    h, w = alpha.shape
    labels = np.zeros((h, w), dtype=np.int32)
    comps_meta: list[tuple[int, int, tuple[int, int, int, int]]] = []
    cur_label = 0

    for y in range(h):
        for x in range(w):
            if alpha[y, x] and labels[y, x] == 0:
                cur_label += 1
                q = deque([(y, x)])
                labels[y, x] = cur_label
                min_x = max_x = x
                min_y = max_y = y
                area = 0
                while q:
                    cy, cx = q.popleft()
                    area += 1
                    if cx < min_x:
                        min_x = cx
                    if cx > max_x:
                        max_x = cx
                    if cy < min_y:
                        min_y = cy
                    if cy > max_y:
                        max_y = cy
                    for dy in (-1, 0, 1):
                        for dx in (-1, 0, 1):
                            ny, nx = cy + dy, cx + dx
                            if 0 <= ny < h and 0 <= nx < w and alpha[ny, nx] and labels[ny, nx] == 0:
                                labels[ny, nx] = cur_label
                                q.append((ny, nx))
                comps_meta.append((area, cur_label, (min_x, min_y, max_x, max_y)))

    # Propagate labels by 3px BFS into faint anti-aliased fringe (0 < alpha <= alpha_thresh)
    fringe = (rgba[:, :, 3] > 0) & (labels == 0)
    if np.any(fringe):
        q_bfs: deque[tuple[int, int]] = deque()
        ys, xs = np.where(labels > 0)
        for y, x in zip(ys.tolist(), xs.tolist()):
            for dy in (-1, 0, 1):
                for dx in (-1, 0, 1):
                    ny, nx = y + dy, x + dx
                    if 0 <= ny < h and 0 <= nx < w and fringe[ny, nx]:
                        q_bfs.append((y, x))
                        break
        visited_fringe = np.zeros((h, w), dtype=bool)
        while q_bfs:
            cy, cx = q_bfs.popleft()
            lbl = labels[cy, cx]
            for dy in (-1, 0, 1):
                for dx in (-1, 0, 1):
                    ny, nx = cy + dy, cx + dx
                    if 0 <= ny < h and 0 <= nx < w and fringe[ny, nx] and not visited_fringe[ny, nx]:
                        visited_fringe[ny, nx] = True
                        labels[ny, nx] = lbl
                        q_bfs.append((ny, nx))

    comps_meta.sort(key=lambda item: item[0], reverse=True)
    results: list[tuple[int, tuple[int, int, int, int], np.ndarray]] = []
    for area, lbl, bbox in comps_meta:
        layer = np.zeros_like(rgba)
        mask = labels == lbl
        layer[mask] = rgba[mask]
        results.append((area, bbox, layer))
    return results


def map_hd_layers_to_ss_canvas(
    hd_path: Path,
    frame_w: int,
    frame_h: int,
    paste_x: int,
    paste_y: int,
    target_w: int,
    target_h: int,
) -> list[Image.Image]:
    """Maps separated HD transparent layers onto a 4x supersampled frame canvas matching Frame 0 placement."""
    hd_im = Image.open(hd_path).convert("RGBA")
    hd_arr = np.array(hd_im)
    ys, xs = np.where(hd_arr[:, :, 3] > 128)
    hx0, hy0, hx1, hy1 = int(xs.min()), int(ys.min()), int(xs.max()), int(ys.max())

    comps = extract_components(hd_arr)
    ss_w, ss_h = frame_w * SS, frame_h * SS
    out_layers: list[Image.Image] = []
    for _, _, layer_arr in comps:
        cropped = Image.fromarray(layer_arr).crop((hx0, hy0, hx1 + 1, hy1 + 1))
        resized = cropped.resize((target_w * SS, target_h * SS), Image.Resampling.LANCZOS)
        canvas = Image.new("RGBA", (ss_w, ss_h), (0, 0, 0, 0))
        canvas.paste(resized, (paste_x * SS, paste_y * SS))
        out_layers.append(canvas)
    return out_layers


def get_layer_bbox(im: Image.Image) -> tuple[int, int, int, int]:
    bbox = im.getbbox()
    if bbox is None:
        return (0, 0, im.width, im.height)
    return bbox


def transform_anchored_bottom(
    layer: Image.Image,
    sx: float = 1.0,
    sy: float = 1.0,
    dx_1x: float = 0.0,
    lift_1x: float = 0.0,
    rot_deg: float = 0.0,
) -> Image.Image:
    """Applies squash/stretch anchored at the layer's bottom center, plus vertical lift & gentle tilt."""
    x0, y0, x1, y1 = get_layer_bbox(layer)
    bw = max(1, x1 - x0)
    bh = max(1, y1 - y0)
    crop = layer.crop((x0, y0, x1, y1))

    nw = max(1, int(round(bw * sx)))
    nh = max(1, int(round(bh * sy)))
    scaled = crop.resize((nw, nh), Image.Resampling.BICUBIC)
    if abs(rot_deg) > 1e-3:
        scaled = scaled.rotate(rot_deg, resample=Image.Resampling.BICUBIC, expand=True)

    cx_orig = (x0 + x1) / 2.0
    bot_orig = float(y1)

    paste_x = int(round(cx_orig - scaled.width / 2.0 + dx_1x * SS))
    paste_y = int(round(bot_orig - scaled.height + lift_1x * SS))

    out = Image.new("RGBA", layer.size, (0, 0, 0, 0))
    out.alpha_composite(scaled, (paste_x, paste_y))
    return out


def transform_around_center(
    layer: Image.Image,
    scale: float = 1.0,
    dx_1x: float = 0.0,
    dy_1x: float = 0.0,
    rot_deg: float = 0.0,
    alpha_mul: float = 1.0,
) -> Image.Image:
    """Scales, rotates, and translates a floating component (paw, sparkle, droplet) around its centroid."""
    x0, y0, x1, y1 = get_layer_bbox(layer)
    bw = max(1, x1 - x0)
    bh = max(1, y1 - y0)
    crop = layer.crop((x0, y0, x1, y1))

    nw = max(1, int(round(bw * scale)))
    nh = max(1, int(round(bh * scale)))
    scaled = crop.resize((nw, nh), Image.Resampling.BICUBIC)
    if abs(rot_deg) > 1e-3:
        scaled = scaled.rotate(rot_deg, resample=Image.Resampling.BICUBIC, expand=True)

    if alpha_mul < 0.999:
        arr = np.array(scaled)
        arr[:, :, 3] = np.clip(arr[:, :, 3].astype(np.float32) * alpha_mul, 0, 255).astype(np.uint8)
        scaled = Image.fromarray(arr)

    cx = (x0 + x1) / 2.0 + dx_1x * SS
    cy = (y0 + y1) / 2.0 + dy_1x * SS
    px = int(round(cx - scaled.width / 2.0))
    py = int(round(cy - scaled.height / 2.0))
    # Clamp inside safe margin so floating sparkles never clip canvas edges
    px = max(2 * SS, min(layer.width - scaled.width - 2 * SS, px))
    py = max(2 * SS, min(layer.height - scaled.height - 2 * SS, py))

    out = Image.new("RGBA", layer.size, (0, 0, 0, 0))
    out.alpha_composite(scaled, (px, py))
    return out


def bilinear_sample_rgba(arr: np.ndarray, sample_x: np.ndarray, sample_y: np.ndarray) -> np.ndarray:
    """Premultiplied-alpha bilinear sampler for artifact-free smooth mesh warps."""
    h, w, _ = arr.shape
    sx = np.clip(sample_x, 0.0, w - 1.001)
    sy = np.clip(sample_y, 0.0, h - 1.001)

    x0 = np.floor(sx).astype(np.int32)
    y0 = np.floor(sy).astype(np.int32)
    x1 = np.minimum(x0 + 1, w - 1)
    y1 = np.minimum(y0 + 1, h - 1)

    fx = (sx - x0)[..., None].astype(np.float32)
    fy = (sy - y0)[..., None].astype(np.float32)

    # Premultiply RGB by alpha so transparent boundaries never bleed dark halos
    arr_f = arr.astype(np.float32)
    alpha_norm = arr_f[:, :, 3:4] / 255.0
    premul = np.concatenate([arr_f[:, :, :3] * alpha_norm, arr_f[:, :, 3:4]], axis=2)

    p00 = premul[y0, x0]
    p10 = premul[y0, x1]
    p01 = premul[y1, x0]
    p11 = premul[y1, x1]

    top = p00 * (1.0 - fx) + p10 * fx
    bot = p01 * (1.0 - fx) + p11 * fx
    interp = top * (1.0 - fy) + bot * fy

    out = np.zeros_like(arr)
    a_out = np.clip(interp[:, :, 3], 0.0, 255.0)
    nonzero = a_out > 0.5
    out[:, :, 3] = np.round(a_out).astype(np.uint8)
    for c in range(3):
        rgb_c = np.zeros_like(a_out)
        rgb_c[nonzero] = interp[:, :, c][nonzero] / (a_out[nonzero] / 255.0)
        out[:, :, c] = np.clip(np.round(rgb_c), 0.0, 255.0).astype(np.uint8)

    outside = (sample_x < 0) | (sample_x >= w - 1) | (sample_y < 0) | (sample_y >= h - 1)
    out[outside] = 0
    return out


def build_celebrate_strip() -> list[dict[str, float]]:
    """
    6-frame `celebrate.webp` (1152x192, 6x 192x192, fps=9):
    Grounded squash-and-stretch star jump + independent cheering paw + twinkling star sparkles.
    """
    layers = map_hd_layers_to_ss_canvas(
        HD_DIR / "starbean_03_celebrate_star.png",
        frame_w=192,
        frame_h=192,
        paste_x=12,
        paste_y=8,
        target_w=167,
        target_h=172,
    )
    body, right_paw, spark_top, spark_left, spark_mid = layers[:5]
    bx0, by0, bx1, by1 = get_layer_bbox(body)
    body_h_1x = (by1 - by0) / SS
    crown_from_bot_1x = (by1 / SS) - 35.0

    # Keyframes: (body_sx, body_sy, lift_1x, body_rot, paw_dx, paw_dy, paw_rot, s_top, s_left, s_mid)
    keyframes = [
        (1.000, 1.000, 0.0, 0.0, 0.0, 0.0, 0.0, 1.00, 1.00, 1.00),     # F0: Base cheerful hold
        (1.045, 0.945, 0.0, 0.8, -1.0, 3.2, 6.0, 0.84, 0.82, 0.88),    # F1: Anticipation crouch (pinned feet)
        (0.972, 1.032, -5.0, -1.4, 1.5, -6.5, -8.0, 1.14, 1.18, 1.08), # F2: Upward launch
        (0.985, 1.018, -7.2, -2.0, 2.4, -9.5, -13.0, 1.24, 1.26, 0.92),# F3: Apex star cheer (held 2 beats)
        (1.000, 1.000, -3.2, -0.8, 1.0, -4.5, -4.5, 1.08, 1.06, 1.16), # F4: Smooth descent
        (1.028, 0.968, 0.0, 0.5, -0.5, 1.8, 3.0, 0.92, 0.90, 0.95),    # F5: Cushioned landing (pinned feet)
    ]

    frames_1x: list[Image.Image] = []
    offsets: list[dict[str, float]] = []

    for idx, (bsx, bsy, lift, brot, pdx, pdy, prot, st, sl, sm) in enumerate(keyframes):
        canvas = Image.new("RGBA", (192 * SS, 192 * SS), (0, 0, 0, 0))
        if idx == 0:
            for lyr in (body, right_paw, spark_top, spark_left, spark_mid):
                canvas.alpha_composite(lyr)
            offsets.append({"dx": 0.0, "dy": 0.0})
        else:
            b_t = transform_anchored_bottom(body, sx=bsx, sy=bsy, lift_1x=lift, rot_deg=brot)
            p_t = transform_around_center(right_paw, scale=1.02 if lift < 0 else 0.99, dx_1x=pdx, dy_1x=pdy, rot_deg=prot)
            st_t = transform_around_center(spark_top, scale=st, dy_1x=-1.0 if lift < -4 else 0.0, rot_deg=-brot * 3.0)
            sl_t = transform_around_center(spark_left, scale=sl, dy_1x=lift * 0.35, rot_deg=brot * 4.0)
            sm_t = transform_around_center(spark_mid, scale=sm, dy_1x=lift * 0.25)
            for lyr in (b_t, p_t, st_t, sl_t, sm_t):
                canvas.alpha_composite(lyr)

            # Exact crown/eye tracking offset for SVG accessory overlay
            dy_acc = lift - crown_from_bot_1x * (bsy - 1.0)
            dx_acc = -math.sin(math.radians(brot)) * (body_h_1x * 0.55)
            offsets.append({"dx": round(dx_acc, 2), "dy": round(dy_acc, 2)})

        frames_1x.append(canvas.resize((192, 192), Image.Resampling.LANCZOS))

    strip = Image.new("RGBA", (192 * len(frames_1x), 192), (0, 0, 0, 0))
    for i, frm in enumerate(frames_1x):
        strip.paste(frm, (i * 192, 0))
    strip.save(PUBLIC_MASCOT_DIR / "celebrate.webp", "WEBP", quality=92, method=6)
    return offsets


def warp_sus_body(
    body_ss: Image.Image,
    lean_1x: float,
    crouch_sy: float,
    squint_strength: float,
) -> Image.Image:
    """
    Smooth bottom-anchored accusing lean + localized eye-band squint warp in 4x supersampled space.
    Feet at y_bot stay 100% immobile while upper torso leans left and suspicious eyes narrow/blink.
    """
    arr = np.array(body_ss)
    h, w, _ = arr.shape
    x0, y0, x1, y1 = get_layer_bbox(body_ss)
    y_bot = float(y1)
    body_h = max(1.0, float(y1 - y0))

    yy, xx = np.meshgrid(np.arange(h, dtype=np.float32), np.arange(w, dtype=np.float32), indexing="ij")

    # Normalized height above ground (0 at feet -> 1 at crown)
    rel_up = np.clip((y_bot - yy) / body_h, 0.0, 1.2)

    # Forward/left lean: output pixel at xx samples from xx - dx_shift
    dx_shift = (lean_1x * SS) * (rel_up ** 1.15)
    src_x = xx - dx_shift

    # Gentle vertical crouch anchored at y_bot
    src_y = y_bot - (y_bot - yy) / crouch_sy

    # Localized eye-band vertical compression (pulls upper flat eyelid down toward eye center y=80.5)
    if squint_strength > 1e-3:
        eye_cy = 80.5 * SS
        sigma_y = 6.2 * SS
        # Horizontal mask spanning the cream face visor (x = 54..124 in 1x)
        visor_mask = 1.0 / (1.0 + np.exp(-((src_x - 53 * SS) / (3.0 * SS)))) * (
            1.0 / (1.0 + np.exp(((src_x - 125 * SS) / (3.0 * SS))))
        )
        dy_from_eye = src_y - eye_cy
        gauss_y = np.exp(-0.5 * ((dy_from_eye / sigma_y) ** 2))
        # Upper eyelid moves down more strongly than lower rim moves up -> classic suspicious glare squint!
        asym = np.where(dy_from_eye < 0, 0.72, 0.35)
        src_y = src_y - dy_from_eye * (squint_strength * asym) * gauss_y * visor_mask

    warped = bilinear_sample_rgba(arr, src_x, src_y)
    return Image.fromarray(warped)


def build_sus_strip() -> list[dict[str, float]]:
    """
    6-frame `sus.webp` (1152x192, 6x 192x192, fps=8, nativeFacing='left'):
    Pinned-feet forward lean + double accusing finger jab + narrowed glare squint & quick blink.
    """
    layers = map_hd_layers_to_ss_canvas(
        HD_DIR / "starbean_05_sus_glare.png",
        frame_w=192,
        frame_h=192,
        paste_x=12,
        paste_y=12,
        target_w=167,
        target_h=170,
    )
    body, hand = layers[:2]
    _, by0, _, by1 = get_layer_bbox(body)
    body_h_1x = (by1 - by0) / SS
    eye_rel_up = ((by1 / SS) - 80.0) / body_h_1x

    # Keyframes: (lean_1x, crouch_sy, squint, hand_dx_1x, hand_dy_1x, hand_rot_deg)
    keyframes = [
        (0.0, 1.000, 0.00, 0.0, 0.0, 0.0),    # F0: Base suspicious glare (held 3 beats)
        (-2.6, 0.992, 0.28, 2.0, 0.5, 3.0),   # F1: Lean-in & wind-up squint
        (-4.4, 0.986, 0.42, -6.8, -1.2, -3.5),# F2: Sharp accusing poke OUT!
        (-3.8, 0.990, 0.35, -1.6, 0.4, 1.2),  # F3: Mid-poke recoil (timeline plays 2->3->2->3 double jab!)
        (-2.0, 0.994, 0.78, -2.5, 0.0, 0.0),  # F4: Quick suspicious narrow-blink while easing back
        (-0.7, 0.998, 0.12, -0.7, 0.0, 0.0),  # F5: Smooth settle to base stance
    ]

    frames_1x: list[Image.Image] = []
    offsets: list[dict[str, float]] = []

    for idx, (lean, c_sy, squint, hdx, hdy, hrot) in enumerate(keyframes):
        canvas = Image.new("RGBA", (192 * SS, 192 * SS), (0, 0, 0, 0))
        if idx == 0:
            canvas.alpha_composite(body)
            canvas.alpha_composite(hand)
            offsets.append({"dx": 0.0, "dy": 0.0})
        else:
            b_t = warp_sus_body(body, lean_1x=lean, crouch_sy=crouch_sy if False else c_sy, squint_strength=squint)
            h_t = transform_around_center(hand, scale=1.03 if hdx < -4 else 1.0, dx_1x=hdx, dy_1x=hdy, rot_deg=hrot)
            canvas.alpha_composite(b_t)
            canvas.alpha_composite(h_t)

            dx_acc = lean * (eye_rel_up ** 1.15)
            dy_acc = ((by1 / SS) - 80.0) * (1.0 - c_sy)
            offsets.append({"dx": round(dx_acc, 2), "dy": round(dy_acc, 2)})

        frames_1x.append(canvas.resize((192, 192), Image.Resampling.LANCZOS))

    strip = Image.new("RGBA", (192 * len(frames_1x), 192), (0, 0, 0, 0))
    for i, frm in enumerate(frames_1x):
        strip.paste(frm, (i * 192, 0))
    strip.save(PUBLIC_MASCOT_DIR / "sus.webp", "WEBP", quality=92, method=6)
    return offsets


def draw_sigh_puff_ss(canvas_size: tuple[int, int], cx_1x: float, cy_1x: float, scale: float, alpha_mul: float) -> Image.Image:
    """Draws a crisp cel-shaded comic sigh puff ('呼~') matching Starbean's #18201C ink line weight."""
    layer = Image.new("RGBA", canvas_size, (0, 0, 0, 0))
    draw = ImageDraw.Draw(layer)
    cx = cx_1x * SS
    cy = cy_1x * SS
    s = scale * SS

    blobs = [
        (cx - 5.2 * s, cy + 1.2 * s, 5.2 * s),
        (cx + 4.8 * s, cy + 1.5 * s, 4.6 * s),
        (cx - 0.2 * s, cy - 2.2 * s, 6.2 * s),
    ]
    ink_pad = 3.2 * SS
    # Outer #18201C comic outline
    for bx, by, br in blobs:
        r_out = br + ink_pad
        draw.ellipse((bx - r_out, by - r_out, bx + r_out, by + r_out), fill=INK_RGBA)
    # Soft cel-shadow base
    for bx, by, br in blobs:
        draw.ellipse((bx - br, by - br, bx + br, by + br), fill=(221, 236, 228, 255))
    # Warm cream-white inner highlight shifted slightly up
    for bx, by, br in blobs:
        r_in = br * 0.88
        draw.ellipse((bx - r_in, by - r_in - 1.1 * s, bx + r_in, by + r_in - 1.1 * s), fill=(253, 250, 240, 255))

    # Tiny trailing puff dot toward Starbean's face
    dot_x, dot_y, dot_r = cx + 11.5 * s, cy + 6.5 * s, 2.4 * s
    draw.ellipse((dot_x - dot_r - ink_pad * 0.8, dot_y - dot_r - ink_pad * 0.8, dot_x + dot_r + ink_pad * 0.8, dot_y + dot_r + ink_pad * 0.8), fill=INK_RGBA)
    draw.ellipse((dot_x - dot_r, dot_y - dot_r, dot_x + dot_r, dot_y + dot_r), fill=(253, 250, 240, 255))

    if alpha_mul < 0.999:
        arr = np.array(layer)
        arr[:, :, 3] = np.clip(arr[:, :, 3].astype(np.float32) * alpha_mul, 0, 255).astype(np.uint8)
        layer = Image.fromarray(arr)
    return layer


def build_exhausted_strip() -> list[dict[str, float]]:
    """
    6-frame `exhausted.webp` (1728x192, 6x 288x192, fps=6.5, wide=True):
    Stationary open laptop + deep tired inhale -> pancake exhale sigh + cel-shaded sigh puff.
    Returns per-frame accessory tracking offsets for the 288x192 wide head/eye rig.
    """
    layers = map_hd_layers_to_ss_canvas(
        HD_DIR / "starbean_06_exhausted_done.png",
        frame_w=288,
        frame_h=192,
        paste_x=12,
        paste_y=63,
        target_w=264,
        target_h=113,
    )
    body, laptop, drop = layers[:3]
    bx0, _, bx1, by1 = get_layer_bbox(body)
    body_cx_1x = (bx0 + bx1) / (2.0 * SS)
    body_bot_1x = by1 / SS
    head_ref_x = 168.0
    head_ref_y = 112.0

    # Keyframes: (body_sx, body_sy, drop_dy_1x, drop_scale, drop_alpha, puff_cfg | None)
    keyframes: list[tuple[float, float, float, float, float, tuple[float, float, float, float] | None]] = [
        (1.000, 1.000, 0.0, 1.00, 1.00, None),                       # F0: Resting exhausted flop (held 3 beats)
        (0.990, 1.036, -1.4, 0.97, 1.00, None),                      # F1: Deep tired inhale 1
        (0.980, 1.066, -2.5, 0.94, 1.00, None),                      # F2: Peak inhale
        (1.034, 0.930, 2.2, 1.04, 0.95, (116.0, 62.0, 0.92, 0.96)),  # F3: Big pancake sigh + puff! (held 2 beats)
        (1.024, 0.948, 3.2, 0.96, 0.80, (111.0, 51.0, 0.76, 0.62)),  # F4: Puff floats up & fades
        (1.008, 0.982, 0.8, 0.99, 0.92, None),                       # F5: Smooth recovery to F0
    ]

    frames_1x: list[Image.Image] = []
    offsets: list[dict[str, float]] = []
    for idx, (bsx, bsy, ddy, dsc, dal, puff) in enumerate(keyframes):
        canvas = Image.new("RGBA", (288 * SS, 192 * SS), (0, 0, 0, 0))
        if idx == 0:
            canvas.alpha_composite(body)
            canvas.alpha_composite(laptop)
            canvas.alpha_composite(drop)
            offsets.append({"dx": 0.0, "dy": 0.0})
        else:
            b_t = transform_anchored_bottom(body, sx=bsx, sy=bsy)
            d_t = transform_around_center(drop, scale=dsc, dy_1x=ddy, alpha_mul=dal)
            canvas.alpha_composite(b_t)
            canvas.alpha_composite(laptop)
            canvas.alpha_composite(d_t)
            if puff is not None:
                px, py, psc, pal = puff
                puff_layer = draw_sigh_puff_ss(canvas.size, px, py, psc, pal)
                canvas.alpha_composite(puff_layer)

            dx_acc = (head_ref_x - body_cx_1x) * (bsx - 1.0)
            dy_acc = -(body_bot_1x - head_ref_y) * (bsy - 1.0)
            offsets.append({"dx": round(dx_acc, 2), "dy": round(dy_acc, 2)})

        frames_1x.append(canvas.resize((288, 192), Image.Resampling.LANCZOS))

    strip = Image.new("RGBA", (288 * len(frames_1x), 192), (0, 0, 0, 0))
    for i, frm in enumerate(frames_1x):
        strip.paste(frm, (i * 288, 0))
    strip.save(PUBLIC_MASCOT_DIR / "exhausted.webp", "WEBP", quality=92, method=6)
    return offsets


def measure_visor_frame_offsets(
    webp_name: str,
    frame_w: int,
    frames: int,
    roi_box: tuple[int, int, int, int] | None = None,
) -> list[dict[str, float]]:
    """Measures exact per-frame cream visor centroid shifts on an existing WebP strip."""
    im = Image.open(PUBLIC_MASCOT_DIR / webp_name).convert("RGBA")
    arr = np.array(im)
    centers: list[tuple[float, float]] = []
    for i in range(frames):
        f = arr[:, i * frame_w : (i + 1) * frame_w]
        if roi_box is not None:
            x0, y0, x1, y1 = roi_box
            sub = f[y0:y1, x0:x1]
            visor = (sub[:, :, 3] > 200) & (sub[:, :, 0] > 228) & (sub[:, :, 1] > 212) & (sub[:, :, 2] > 175)
            ys, xs = np.where(visor)
            centers.append((float(xs.mean() + x0), float(ys.mean() + y0)))
        else:
            visor = (f[:, :, 3] > 200) & (f[:, :, 0] > 235) & (f[:, :, 1] > 220) & (f[:, :, 2] > 190)
            ys, xs = np.where(visor)
            centers.append((float(xs.mean()), float(ys.mean())))
    cx0, cy0 = centers[0]
    return [{"dx": round(cx - cx0, 2), "dy": round(cy - cy0, 2)} for cx, cy in centers]


def compute_frame_body_weights(frame_rgba: np.ndarray, clip_id: str) -> np.ndarray:
    """
    Computes a clean [0.0 .. 1.0] body-recolor weight mask for one sprite frame:
    - 1.0 on Starbean's amber body, twin ears, arms, and feet (including cel highlights & shadows);
    - Smooth [0..1] feather across the 2px anti-aliased amber-to-ink border (zero yellow halo);
    - Strictly 0.0 on the forest-green backpack, twin gold backpack stars, cream face visor,
      open book pages, laptop screen/chassis, deep-blue sleep mask, floating sparkles,
      and `celebrate` starry eyes (`★★`).
    """
    r = frame_rgba[:, :, 0].astype(np.float32)
    g = frame_rgba[:, :, 1].astype(np.float32)
    b = frame_rgba[:, :, 2].astype(np.float32)
    a = frame_rgba[:, :, 3].astype(np.float32)

    maxc = np.maximum(np.maximum(r, g), b)
    minc = np.minimum(np.minimum(r, g), b)
    delta = maxc - minc
    sat = np.where(maxc > 1.0, delta / np.maximum(maxc, 1.0), 0.0)
    val = maxc / 255.0

    hue = np.zeros_like(maxc)
    mr = (delta > 1.0) & (maxc == r)
    mg = (delta > 1.0) & (maxc == g)
    mb = (delta > 1.0) & (maxc == b)
    hue[mr] = (60.0 * ((g[mr] - b[mr]) / np.maximum(delta[mr], 1.0))) % 360.0
    hue[mg] = 60.0 * ((b[mg] - r[mg]) / np.maximum(delta[mg], 1.0)) + 120.0
    hue[mb] = 60.0 * ((r[mb] - g[mb]) / np.maximum(delta[mb], 1.0)) + 240.0

    amber_core = (a > 40) & (hue >= 16.0) & (hue <= 56.0) & (sat >= 0.46) & (val >= 0.34) & (b < 126.0)
    green_px = (a > 40) & (hue >= 78.0) & (hue <= 185.0) & (sat >= 0.18) & (val >= 0.18)
    green_near = dilate_bool(green_px, radius=5)
    cream_px = (a > 80) & (val >= 0.72) & (sat < 0.46) & (b >= 122.0) & (r >= g - 4.0)
    opaque = a > 24

    h, w = amber_core.shape
    vis = np.zeros_like(amber_core, dtype=bool)
    body_core = np.zeros_like(amber_core, dtype=bool)

    for y in range(h):
        for x in range(w):
            if amber_core[y, x] and not vis[y, x]:
                q = deque([(y, x)])
                vis[y, x] = True
                pts: list[tuple[int, int]] = []
                while q:
                    cy, cx = q.popleft()
                    pts.append((cy, cx))
                    for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                        ny, nx = cy + dy, cx + dx
                        if 0 <= ny < h and 0 <= nx < w and amber_core[ny, nx] and not vis[ny, nx]:
                            vis[ny, nx] = True
                            q.append((ny, nx))

                area = len(pts)
                if area < 22:
                    continue

                ys = [p[0] for p in pts]
                xs = [p[1] for p in pts]
                bx0, by0, bx1, by1 = min(xs), min(ys), max(xs), max(ys)

                # 1. Protect gold twin-star emblem on the forest-green backpack
                gn_ratio = float(np.mean([green_near[p[0], p[1]] for p in pts]))
                if area < 130 and gn_ratio > 0.40:
                    continue

                # 2. Protect celebrate's golden `★★` star eyes inside the cream face visor
                if clip_id == "celebrate" and area < 340 and bx0 >= 74 and bx1 <= 142 and by0 >= 42 and by1 <= 96:
                    continue

                # 3. Protect detached floating star sparkles
                oq = deque([(ys[0], xs[0])])
                ovis = {(ys[0], xs[0])}
                while oq and len(ovis) <= 380:
                    cy, cx = oq.popleft()
                    for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                        ny, nx = cy + dy, cx + dx
                        if 0 <= ny < h and 0 <= nx < w and opaque[ny, nx] and (ny, nx) not in ovis:
                            ovis.add((ny, nx))
                            oq.append((ny, nx))
                if len(ovis) <= 380:
                    continue

                for py, px in pts:
                    body_core[py, px] = True

    # Smooth 2px anti-aliased edge transition into #18201C ink outlines (eliminates yellow rim)
    fringe_zone = dilate_bool(body_core, radius=2) & (~body_core) & (~cream_px) & (~green_px)
    warm_fringe = fringe_zone & (a > 12) & (hue >= 14.0) & (hue <= 64.0) & (b < 145.0)

    weights = np.zeros((h, w), dtype=np.float32)
    weights[body_core] = 1.0
    if np.any(warm_fringe):
        w_sat = np.clip((sat[warm_fringe] - 0.16) / 0.30, 0.0, 1.0)
        w_val = np.clip((val[warm_fringe] - 0.12) / 0.22, 0.0, 1.0)
        weights[warm_fringe] = np.clip(w_sat * w_val, 0.0, 1.0)

    return weights


def remap_strip_to_skin(
    strip_rgba: np.ndarray,
    clip_id: str,
    frame_w: int,
    palette: dict[str, tuple[int, int, int]],
) -> np.ndarray:
    """Applies piecewise cel-shaded luminance tone mapping exclusively to Starbean's body mask."""
    out = strip_rgba.copy()
    frames = strip_rgba.shape[1] // frame_w

    sh = np.array(palette["shadow"], dtype=np.float32)
    bd = np.array(palette["body"], dtype=np.float32)
    hi = np.array(palette["highlight"], dtype=np.float32)
    sp = hi * 0.55 + np.array([255.0, 255.0, 255.0], dtype=np.float32) * 0.45

    y_knots = np.array([0.114, 0.529, 0.729, 0.845, 1.000], dtype=np.float32)
    c_knots = np.stack([INK_RGB, sh, bd, hi, sp], axis=0)

    for f_idx in range(frames):
        x0 = f_idx * frame_w
        x1 = x0 + frame_w
        frame = strip_rgba[:, x0:x1]
        weights = compute_frame_body_weights(frame, clip_id)
        active = weights > 1e-3
        if not np.any(active):
            continue

        rgb_orig = frame[:, :, :3][active].astype(np.float32)
        luma = (0.299 * rgb_orig[:, 0] + 0.587 * rgb_orig[:, 1] + 0.114 * rgb_orig[:, 2]) / 255.0

        mapped = np.zeros_like(rgb_orig)
        for ch in range(3):
            mapped[:, ch] = np.interp(luma, y_knots, c_knots[:, ch])

        w_col = weights[active][:, None]
        blended = np.clip(np.round(rgb_orig * (1.0 - w_col) + mapped * w_col), 0.0, 255.0).astype(np.uint8)
        frame_out = out[:, x0:x1]
        frame_out_rgb = frame_out[:, :, :3]
        frame_out_rgb[active] = blended

    return out


def build_skin_variants(manifest: dict[str, Any]) -> None:
    """Generates zero-color-cast WebP sprite strips for coral, emerald, and cobalt skins."""
    for skin_id in SKIN_PALETTES:
        skin_dir = PUBLIC_MASCOT_DIR / "skins" / skin_id
        skin_dir.mkdir(parents=True, exist_ok=True)

    for clip_id, clip in manifest["clips"].items():
        src_path = PUBLIC_MASCOT_DIR / clip["file"]
        base_rgba = np.array(Image.open(src_path).convert("RGBA"))
        fw = int(clip["frameWidth"])
        for skin_id, palette in SKIN_PALETTES.items():
            remapped = remap_strip_to_skin(base_rgba, clip_id, fw, palette)
            dest_path = PUBLIC_MASCOT_DIR / "skins" / skin_id / clip["file"]
            Image.fromarray(remapped).save(dest_path, "WEBP", quality=90, method=6)


def build_pet_manifest(
    idle_offsets: list[dict[str, float]],
    working_offsets: list[dict[str, float]],
    celebrate_offsets: list[dict[str, float]],
    sus_offsets: list[dict[str, float]],
    exhausted_offsets: list[dict[str, float]],
) -> dict[str, Any]:
    """Constructs the canonical `pet.json` v2 manifest (Single Source of Truth)."""
    return {
        "id": "starbean",
        "displayName": "星豆 Starbean",
        "description": "HOKSE DSE AI study companion mascot package",
        "version": 2,
        "spriteVersionNumber": 2,
        "format": "webp-strips",
        "basePath": "/mascot/starbean",
        "skins": {
            "amber": "/mascot/starbean",
            "coral": "/mascot/starbean/skins/coral",
            "emerald": "/mascot/starbean/skins/emerald",
            "cobalt": "/mascot/starbean/skins/cobalt",
        },
        "moodMap": {
            "idle": {"default": "idle"},
            "thinking": {"default": "working", "compact": "focus"},
            "streaming": {"default": "working", "compact": "focus"},
            "quizGenerating": {"default": "working", "compact": "focus"},
            "grading": {"default": "working", "compact": "focus"},
            "exhausted": {"default": "exhausted", "compact": "sitting"},
            "error": {"default": "exhausted", "compact": "sitting"},
            "nap": {"default": "nap", "compact": "sitting"},
            "sleepy": {"default": "nap", "compact": "sitting"},
            "rolling": {"default": "rolling"},
            "sitting": {"default": "sitting"},
            "celebrate": {"default": "celebrate"},
            "focus": {"default": "focus"},
            "sus": {"default": "sus"},
            "happy": {"default": "hero_wave"},
            "patrol": {"default": "hero_wave"},
            "dragged": {"default": "hero_wave"},
            "comfort": {"default": "hero_wave"},
        },
        "clips": {
            "idle": {
                "file": "idle.webp",
                "frames": 8,
                "frameWidth": 192,
                "frameHeight": 192,
                "fps": 7.5,
                "wide": False,
                "loop": True,
                "nativeFacing": "right",
                "timeline": [0, 0, 1, 2, 1, 0, 0, 0, 3, 4, 5, 6, 7, 0],
                "accessoryAnchor": {
                    "leftEyeX": 103,
                    "rightEyeX": 133,
                    "eyeY": 80,
                    "lensR": 13,
                    "templeLeftX": 78,
                    "templeRightX": 147,
                    "crownX": 98,
                    "crownY": 39,
                    "earX": 123,
                    "earY": 33,
                    "frameOffsets": idle_offsets,
                },
            },
            "working": {
                "file": "working.webp",
                "frames": 8,
                "frameWidth": 288,
                "frameHeight": 192,
                "fps": 10,
                "wide": True,
                "loop": True,
                "nativeFacing": "locked",
                "timeline": [0, 1, 2, 0, 1, 2, 3, 4, 5, 6, 7],
                "accessoryAnchor": {
                    "leftEyeX": 100,
                    "rightEyeX": 127,
                    "eyeY": 90.5,
                    "lensR": 11.5,
                    "templeLeftX": 85,
                    "templeRightX": 148,
                    "crownX": 131,
                    "crownY": 38,
                    "earX": 152,
                    "earY": 30,
                    "frameOffsets": working_offsets,
                },
            },
            "rolling": {
                "file": "rolling.webp",
                "frames": 8,
                "frameWidth": 192,
                "frameHeight": 192,
                "fps": 12,
                "wide": False,
                "loop": True,
                "nativeFacing": "locked",
                "timeline": [0, 1, 2, 3, 4, 5, 6, 7],
            },
            "celebrate": {
                "file": "celebrate.webp",
                "frames": 6,
                "frameWidth": 192,
                "frameHeight": 192,
                "fps": 9,
                "wide": False,
                "loop": True,
                "nativeFacing": "right",
                "timeline": [0, 1, 2, 3, 3, 4, 5, 0, 0],
                "accessoryAnchor": {
                    "leftEyeX": 92,
                    "rightEyeX": 122,
                    "eyeY": 76,
                    "lensR": 13.5,
                    "templeLeftX": 67,
                    "templeRightX": 137,
                    "crownX": 88,
                    "crownY": 35,
                    "earX": 112,
                    "earY": 31,
                    "frameOffsets": celebrate_offsets,
                },
            },
            "sus": {
                "file": "sus.webp",
                "frames": 6,
                "frameWidth": 192,
                "frameHeight": 192,
                "fps": 8,
                "wide": False,
                "loop": True,
                "nativeFacing": "left",
                "timeline": [0, 0, 1, 2, 3, 2, 3, 4, 5, 0, 0, 0],
                "accessoryAnchor": {
                    "leftEyeX": 71,
                    "rightEyeX": 104,
                    "eyeY": 80,
                    "lensR": 13,
                    "templeLeftX": 56,
                    "templeRightX": 128,
                    "crownX": 104,
                    "crownY": 37,
                    "earX": 79,
                    "earY": 32,
                    "frameOffsets": sus_offsets,
                },
            },
            "exhausted": {
                "file": "exhausted.webp",
                "frames": 6,
                "frameWidth": 288,
                "frameHeight": 192,
                "fps": 6.5,
                "wide": True,
                "loop": True,
                "nativeFacing": "locked",
                "timeline": [0, 0, 1, 2, 3, 3, 4, 5, 0, 0, 0],
                "accessoryAnchor": {
                    "leftEyeX": 155,
                    "rightEyeX": 180,
                    "eyeY": 123,
                    "lensR": 10.5,
                    "templeLeftX": 141,
                    "templeRightX": 196,
                    "crownX": 168,
                    "crownY": 88,
                    "earX": 146,
                    "earY": 92,
                    "frameOffsets": exhausted_offsets,
                },
            },
            "hero_wave": {
                "file": "hero_wave.webp",
                "frames": 1,
                "frameWidth": 192,
                "frameHeight": 192,
                "fps": 0,
                "wide": False,
                "loop": False,
                "nativeFacing": "right",
                "accessoryAnchor": {
                    "leftEyeX": 90,
                    "rightEyeX": 120,
                    "eyeY": 77,
                    "lensR": 13,
                    "templeLeftX": 65,
                    "templeRightX": 135,
                    "crownX": 84,
                    "crownY": 37,
                    "earX": 109,
                    "earY": 31,
                },
            },
            "focus": {
                "file": "focus.webp",
                "frames": 1,
                "frameWidth": 192,
                "frameHeight": 192,
                "fps": 0,
                "wide": False,
                "loop": False,
                "nativeFacing": "right",
                "accessoryAnchor": {
                    "leftEyeX": 91,
                    "rightEyeX": 121,
                    "eyeY": 78,
                    "lensR": 13,
                    "templeLeftX": 66,
                    "templeRightX": 135,
                    "crownX": 84,
                    "crownY": 35,
                    "earX": 109,
                    "earY": 29,
                },
            },
            "sitting": {
                "file": "sitting.webp",
                "frames": 1,
                "frameWidth": 192,
                "frameHeight": 192,
                "fps": 0,
                "wide": False,
                "loop": False,
                "nativeFacing": "right",
                "accessoryAnchor": {
                    "leftEyeX": 102,
                    "rightEyeX": 129,
                    "eyeY": 81,
                    "lensR": 12.5,
                    "templeLeftX": 77,
                    "templeRightX": 143,
                    "crownX": 96,
                    "crownY": 39,
                    "earX": 120,
                    "earY": 33,
                },
            },
            "nap": {
                "file": "nap.webp",
                "frames": 1,
                "frameWidth": 288,
                "frameHeight": 192,
                "fps": 0,
                "wide": True,
                "loop": False,
                "nativeFacing": "locked",
                "accessoryAnchor": {
                    "leftEyeX": 54,
                    "rightEyeX": 82,
                    "eyeY": 116,
                    "lensR": 11.5,
                    "templeLeftX": 38,
                    "templeRightX": 100,
                    "crownX": 76,
                    "crownY": 63,
                    "earX": 102,
                    "earY": 46,
                },
            },
        },
    }


def verify_package() -> None:
    data_json = DATA_MASCOT_DIR / "pet.json"
    pub_json = PUBLIC_MASCOT_DIR / "pet.json"
    if not data_json.exists() or not pub_json.exists():
        raise SystemExit("Missing data/mascot/starbean/pet.json or public/mascot/starbean/pet.json")

    raw_data = data_json.read_text(encoding="utf-8")
    raw_pub = pub_json.read_text(encoding="utf-8")
    if raw_data != raw_pub:
        raise SystemExit("pet.json drift detected between data/mascot/starbean and public/mascot/starbean!")

    manifest = json.loads(raw_data)
    skins: dict[str, str] = manifest.get("skins", {})
    for req_skin in ("amber", "coral", "emerald", "cobalt"):
        if req_skin not in skins:
            raise SystemExit(f"Missing skin '{req_skin}' in pet.json skins map")

    base_bytes = 0
    skin_bytes = {k: 0 for k in skins if k != "amber"}

    for clip_id, clip in manifest["clips"].items():
        webp_path = PUBLIC_MASCOT_DIR / clip["file"]
        if not webp_path.exists():
            raise SystemExit(f"Missing WebP sprite file: {webp_path}")
        size_bytes = webp_path.stat().st_size
        base_bytes += size_bytes
        im = Image.open(webp_path).convert("RGBA")
        expected_w = clip["frames"] * clip["frameWidth"]
        expected_h = clip["frameHeight"]
        if im.size != (expected_w, expected_h):
            raise SystemExit(
                f"{clip_id}: expected {expected_w}x{expected_h}, got {im.size[0]}x{im.size[1]}"
            )
        arr = np.array(im)
        fw = clip["frameWidth"]
        for f_idx in range(clip["frames"]):
            cell = arr[:, f_idx * fw : (f_idx + 1) * fw]
            non_empty = int(np.sum(cell[:, :, 3] > 16))
            if non_empty < 500:
                raise SystemExit(f"{clip_id} frame {f_idx} appears empty ({non_empty} opaque px)")
        if "timeline" in clip:
            for step in clip["timeline"]:
                if not (0 <= step < clip["frames"]):
                    raise SystemExit(f"{clip_id} timeline index {step} out of range 0..{clip['frames']-1}")
        if clip["wide"] and "accessoryAnchor" not in clip:
            raise SystemExit(f"Wide clip '{clip_id}' is missing accessoryAnchor!")

        f0 = arr[:, :fw]
        green_prop = (
            (f0[:, :, 3] > 220)
            & (f0[:, :, 1].astype(int) - f0[:, :, 0].astype(int) > 28)
            & (f0[:, :, 1].astype(int) > f0[:, :, 2].astype(int) + 10)
        )
        for skin_id, skin_base in skins.items():
            if skin_id == "amber":
                continue
            rel_dir = skin_base.lstrip("/")
            skin_file = ROOT / "public" / rel_dir / clip["file"]
            if not skin_file.exists():
                raise SystemExit(f"Missing skin sprite: {skin_file}")
            skin_bytes[skin_id] += skin_file.stat().st_size
            s_im = Image.open(skin_file).convert("RGBA")
            if s_im.size != (expected_w, expected_h):
                raise SystemExit(f"{skin_id}/{clip_id}: dimension mismatch {s_im.size}")
            if np.any(green_prop):
                s_f0 = np.array(s_im)[:, :fw]
                green_drift = float(
                    np.mean(np.abs(s_f0[green_prop][:, :3].astype(float) - f0[green_prop][:, :3].astype(float)))
                )
                if green_drift > 8.0:
                    raise SystemExit(
                        f"{skin_id}/{clip_id}: green backpack color cast detected (drift={green_drift:.2f})"
                    )

        print(
            f"  [OK] {clip_id:10s} -> {clip['file']:16s} "
            f"{clip['frames']}f ({im.size[0]:4d}x{im.size[1]:3d}) "
            f"fps={str(clip['fps']):4s} anchor={'yes' if 'accessoryAnchor' in clip else 'no ':3s} "
            f"amber={size_bytes/1024:5.1f} KB"
        )
    print(f"Base amber WebP preload budget: {base_bytes / 1024:.1f} KB ({len(manifest['clips'])} clips)")
    for skin_id, b_count in skin_bytes.items():
        print(f"On-demand skin '{skin_id}' pack size: {b_count / 1024:.1f} KB (zero prop color cast)")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--verify", action="store_true", help="Only verify existing pet.json and WebP strips")
    args = parser.parse_args()

    if not args.verify:
        DATA_MASCOT_DIR.mkdir(parents=True, exist_ok=True)
        PUBLIC_MASCOT_DIR.mkdir(parents=True, exist_ok=True)

        print("Building 6-frame HD WebP sprite strips & wide accessory anchors...")
        celebrate_offsets = build_celebrate_strip()
        sus_offsets = build_sus_strip()
        exhausted_offsets = build_exhausted_strip()
        idle_offsets = measure_visor_frame_offsets("idle.webp", frame_w=192, frames=8)
        working_offsets = measure_visor_frame_offsets(
            "working.webp", frame_w=288, frames=8, roi_box=(88, 60, 148, 108)
        )

        manifest = build_pet_manifest(
            idle_offsets=idle_offsets,
            working_offsets=working_offsets,
            celebrate_offsets=celebrate_offsets,
            sus_offsets=sus_offsets,
            exhausted_offsets=exhausted_offsets,
        )
        print("Generating region-isolated cel-shaded skin packs (coral, emerald, cobalt)...")
        build_skin_variants(manifest)

        serialized = json.dumps(manifest, ensure_ascii=False, indent=2) + "\n"
        (DATA_MASCOT_DIR / "pet.json").write_text(serialized, encoding="utf-8")
        shutil.copyfile(DATA_MASCOT_DIR / "pet.json", PUBLIC_MASCOT_DIR / "pet.json")

    print("Verifying Starbean mascot package contract...")
    verify_package()


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        sys.exit(1)

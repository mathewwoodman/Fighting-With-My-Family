"""Directives, age presets, fighting-game move pack, identity/VN/cut-in/FX/VFX
catalog, wide stage presets, QA review prompt (with badFrames), single-frame
repair prompt, ultimate move planner prompt, and parallax scenery layer prompts
for Flow Studio v2."""

from __future__ import annotations

import re
from typing import Dict, List, Optional, Tuple, Union

CHROMA_HEX = "#FF00FF"

NON_CHIBI_PROPORTION_DIRECTIVE = (
    "ANATOMICAL PROPORTIONS (STRICT NO-CHIBI): Use realistic, athletic, well-proportioned anatomy "
    "with a natural head-to-body ratio (roughly 1:6.5 to 1:7.5 for adults/elders, 1:5.5 for teens, "
    "1:5 for kids). NEVER draw chibi, super-deformed (SD), bobblehead, or oversized heads larger than the torso."
)

FULL_BODY_LOCKED_CAMERA_DIRECTIVE = (
    "FULL-LENGTH HEAD-TO-SHOES FRAMING & LOCKED STATIC CAMERA (ZERO HALF-BODY CROPPING / ZERO SQUEEZING / ZERO ZOOM / ZERO PAN): "
    "Every single cell MUST render the COMPLETE FULL-LENGTH character from the very top of their head/hair down to the soles of their shoes/feet—"
    "NEVER crop to waist-up, knees-up, or half-body on ANY frame. Preserve natural, un-squeezed, un-stretched body proportions. "
    "Lock the virtual camera to one identical fixed orthographic distance, focal length, character scale, and ground baseline across ALL cells: "
    "NEVER zoom in for close-ups, NEVER zoom out, NEVER pan or shift left/right/up/down between frames. "
    "Keep 12-15% empty solid chroma-key margin above the head and below the shoes in every single frame."
)

UPLOADED_REFERENCE_FIDELITY_DIRECTIVE = (
    "UPLOADED REFERENCE EXACT 1:1 IDENTITY & PROPORTIONS LOCK (CRITICAL — NEVER CHIBI): "
    "Match the reference image IDENTICALLY (1:1) in every single frame: exact character identity, face, hair, skin tone, "
    "exact art style and rendering medium, exact realistic body dimensions and anatomical proportions "
    "(exact head-to-body ratio, limb lengths, torso build, silhouette), and exact clothing, footwear, accessories, and colors. "
    "NEVER convert, shrink, or stylize the character into chibi, super-deformed (SD), big-head, or cartoon-cute proportions."
)

MARTIAL_ARTS_COMBAT_DIRECTIVE = (
    "MARTIAL-ARTS FORM & SNAP: Execute every punch, kick, air punch, air kick, throw, and strike with disciplined "
    "martial-arts technique and explosive snap—never loose, soft, or floaty. Show tight coiled anticipation/chamber, "
    "committed hip-and-shoulder torque (or airborne body twist), whip-fast full extension with crisp impact energy lines "
    "at peak contact, and sharp guard recovery."
)

STRICT_CELL_BOUNDARY_DIRECTIVE = (
    "STRICT INVISIBLE CELL BOUNDARIES, SOLID FLAT MAGENTA ONLY (ZERO GRID LINES / ZERO CHECKERBOARD / ZERO OVERLAP): "
    "Divide the canvas into an exact, uniform, COMPLETELY INVISIBLE {cols}x{rows} grid of equal-sized rectangular cells. "
    "Background MUST be ONE single uniform flat solid #FF00FF magenta across the entire canvas — "
    "ABSOLUTELY NEVER draw visible black/purple/white grid lines, divider bars, panel boxes, frame borders, or a grey/white transparency checkerboard pattern! "
    "Every single frame MUST stay completely inside its own cell with at least 12-15% empty solid #FF00FF magenta margin/gutter on ALL four sides (top, bottom, left, right). "
    "NEVER let outstretched fists, kicks, hair, capes, weapons, or impact effects cross the invisible cell boundary, "
    "touch the cell edge, or overlap an adjacent frame. Keep the character centered horizontally inside each cell on a "
    "consistent ground baseline so every cell can be sliced cleanly on a uniform grid."
)

FIGHTER_AGE_OPTIONS: Dict[str, Dict[str, object]] = {
    "kid": {
        "targetHeight": 140,
        "directive": (
            "CHARACTER AGE & STATURE: Child / kid fighter—visibly shorter than an adult fighter "
            "(occupy roughly 65-72% of cell height with extra headroom above the head, feet anchored near the bottom baseline). "
            "Use natural, realistic child proportions (1:5 head-to-body ratio)—NEVER chibi or oversized bobblehead."
        ),
    },
    "teenager": {
        "targetHeight": 168,
        "directive": (
            "CHARACTER AGE & STATURE: Teenager fighter—slightly shorter and leaner than a full-grown adult fighter "
            "(occupy roughly 78-82% of cell height with noticeable headroom above the head). "
            "Use agile, natural teenage athletic proportions (1:5.5 to 1:6 head-to-body ratio)—NEVER chibi or oversized head."
        ),
    },
    "adult": {
        "targetHeight": 188,
        "directive": (
            "CHARACTER AGE & STATURE: Full-grown adult fighter—standard full fighter height and realistic athletic "
            "martial-arts proportions (1:6.5 to 1:7.5 head-to-body ratio, occupying roughly 86-90% of cell height)—NEVER chibi or oversized head."
        ),
    },
    "old-person": {
        "targetHeight": 178,
        "directive": (
            "CHARACTER AGE & STATURE: Elder / older adult fighter—slightly shorter stature (roughly 92-95% of adult height) "
            "with grounded realistic proportions (1:6.5 head-to-body ratio)—NEVER chibi or caricature bobblehead."
        ),
    },
}

DEFAULT_ART_STYLE = (
    "crisp comic-ink 2D arcade fighter illustration with clean dark outlines, cohesive cel shading, "
    "and readable vibrant clothing matching the reference photo"
)


def get_grid_for_frame_count(count: int) -> Dict[str, object]:
    if count <= 4:
        return {"cols": 4, "rows": 1, "totalFrames": 4, "aspectRatio": "16:9"}
    if count == 5:
        return {"cols": 5, "rows": 1, "totalFrames": 5, "aspectRatio": "16:9"}
    if count == 6:
        return {"cols": 3, "rows": 2, "totalFrames": 6, "aspectRatio": "4:3"}
    if count <= 8:
        return {"cols": 4, "rows": 2, "totalFrames": count, "aspectRatio": "16:9"}
    if count == 9:
        return {"cols": 3, "rows": 3, "totalFrames": 9, "aspectRatio": "1:1"}
    if count == 10:
        return {"cols": 5, "rows": 2, "totalFrames": 10, "aspectRatio": "16:9"}
    if count <= 12:
        return {"cols": 4, "rows": 3, "totalFrames": count, "aspectRatio": "16:9"}
    return {"cols": 4, "rows": 4, "totalFrames": 16, "aspectRatio": "1:1"}


# Complete fighting-game move pack mapped directly to this repo's manifest.json animation keys.
# Every move sheet references the likeness-tier _ref_sprite.png, so all entries are tier="volume".
FIGHTER_MOVES: List[Dict[str, object]] = [
    {"key": "idle", "title": "Idle Breathing", "frames": 12, "fps": 8, "loop": True, "combat": False, "core": True, "tier": "volume", "direction": "East (Right)", "action": "2D fighting game standing ready combat idle breathing stance, facing right with subtle knee bounce and arm guard sway"},
    {"key": "selectIdle", "title": "Select Screen Idle", "frames": 12, "fps": 8, "loop": True, "combat": False, "core": True, "tier": "volume", "direction": "East (Right)", "action": "2D fighting game character select screen idle breathing stance, facing right"},
    {"key": "selectConfirm", "title": "Select Screen Confirmed", "frames": 12, "fps": 10, "loop": False, "combat": False, "core": False, "tier": "volume", "direction": "East (Right)", "action": "2D fighting game character selected reaction, confident fist pump and battle-ready smirk"},
    {"key": "intro", "title": "Match Intro / Entrance", "frames": 12, "fps": 12, "loop": False, "combat": False, "core": True, "tier": "volume", "direction": "East (Right)", "action": "2D fighting game pre-fight match intro entrance pose"},
    {"key": "walkForward", "title": "Walk Forward", "frames": 12, "fps": 12, "loop": True, "combat": False, "core": True, "tier": "volume", "direction": "East (Right)", "action": "2D fighting game advancing walk forward in combat guard stance"},
    {"key": "walkBack", "title": "Walk Backwards", "frames": 12, "fps": 12, "loop": True, "combat": False, "core": False, "tier": "volume", "direction": "East (Right)", "action": "2D fighting game retreating walk backwards in combat guard stance"},
    {"key": "jump", "title": "Standing Jump", "frames": 12, "fps": 14, "loop": False, "combat": False, "core": True, "tier": "volume", "direction": "East (Right)", "action": "2D fighting game vertical jump up, apex tuck, and landing recovery"},
    {"key": "crouch", "title": "Duck / Crouch", "frames": 12, "fps": 14, "loop": False, "combat": False, "core": False, "tier": "volume", "direction": "East (Right)", "action": "2D fighting game ducking down into low crouching guard stance"},
    {"key": "flipForward", "title": "Flip Jump Forward", "frames": 12, "fps": 16, "loop": False, "combat": False, "core": False, "tier": "volume", "direction": "East (Right)", "action": "2D fighting game acrobatic forward somersault flip jump"},
    {"key": "flipBack", "title": "Flip Jump Backwards", "frames": 12, "fps": 16, "loop": False, "combat": False, "core": False, "tier": "volume", "direction": "East (Right)", "action": "2D fighting game acrobatic backwards somersault flip jump"},
    {"key": "lightPunch", "title": "Standing Punch", "frames": 12, "fps": 18, "loop": False, "combat": True, "core": True, "tier": "volume", "direction": "East (Right)", "action": "2D martial-arts fighting game snapping straight punch: disciplined combat guard, tight coiled hip-and-shoulder chamber, explosive whip-fast forward fist extension with committed torso torque, crisp impact snap, and tight guard retraction—sharp martial-arts form, never loose or soft"},
    {"key": "heavyPunch", "title": "Heavy Standing Punch", "frames": 12, "fps": 14, "loop": False, "combat": True, "core": False, "tier": "volume", "direction": "East (Right)", "action": "2D martial-arts fighting game heavy cross/hook power punch: deep weight transfer, explosive shoulder-and-hip rotation, forceful fist extension with sharp speed lines, and crisp guard recovery"},
    {"key": "lightKick", "title": "Standing Kick", "frames": 12, "fps": 18, "loop": False, "combat": True, "core": True, "tier": "volume", "direction": "East (Right)", "action": "2D martial-arts fighting game snapping roundhouse / side thrust kick: rooted pivot foot, tight high knee chamber, whip-fast full leg snap at peak extension with disciplined guard hands and torso counterbalance, and sharp recoil back to stance—crisp martial-arts power, never loose or floaty"},
    {"key": "heavyKick", "title": "Heavy Standing Kick", "frames": 12, "fps": 14, "loop": False, "combat": True, "core": False, "tier": "volume", "direction": "East (Right)", "action": "2D martial-arts fighting game high powerhouse spinning kick: committed pivot, explosive full leg extension with sharp speed arc, and grounded guard recovery"},
    {"key": "crouchPunch", "title": "Crouching Punch", "frames": 12, "fps": 16, "loop": False, "combat": True, "core": False, "tier": "volume", "direction": "East (Right)", "action": "2D martial-arts fighting game snapping low crouching jab / rising uppercut: coiled low martial-arts base, explosive shoulder-driven fist snap with locked wrist and committed weight, crisp speed-arc at peak impact, and tight guard recovery—sharp and forceful, never soft"},
    {"key": "crouchKick", "title": "Crouching Kick", "frames": 12, "fps": 16, "loop": False, "combat": True, "core": False, "tier": "volume", "direction": "East (Right)", "action": "2D martial-arts fighting game forceful low crouching sweep kick: planted support hand and low pivot, whip-fast sweeping martial-arts leg strike skimming the ground with crisp speed-arc, and rapid pull-back into guard—sharp and grounded, never loose"},
    {"key": "airPunch", "title": "Air Punch", "frames": 12, "fps": 18, "loop": False, "combat": True, "core": True, "tier": "volume", "direction": "East (Right)", "action": "2D martial-arts fighting game snapping mid-air jumping punch: airborne tucked knee guard, coiled mid-air torso twist, explosive downward-forward martial-arts fist strike with crisp snap and speed-arc at peak extension, and tight aerial guard recovery—sharp and forceful, never soft or floaty"},
    {"key": "airKickForward", "title": "Front Flip Forward Kick", "frames": 12, "fps": 16, "loop": False, "combat": True, "core": False, "tier": "volume", "direction": "East (Right)", "action": "2D martial-arts fighting game explosive aerial front-flip axe/dive kick: tight tucked somersault snapping violently into a disciplined downward-forward martial-arts leg strike with crisp impact arc and sharp snap—never loose or floaty"},
    {"key": "airKickBack", "title": "Backwards Flip Kick", "frames": 12, "fps": 16, "loop": False, "combat": True, "core": False, "tier": "volume", "direction": "East (Right)", "action": "2D martial-arts fighting game explosive aerial backflip crescent flash kick: tight backward tuck snapping into a whip-fast upward martial-arts crescent kick with crisp motion arc and disciplined form—never soft or floaty"},
    {"key": "block", "title": "Standing Block", "frames": 12, "fps": 12, "loop": False, "combat": False, "core": True, "tier": "volume", "direction": "East (Right)", "action": "2D fighting game standing high martial-arts guard block bracing firmly with planted feet against forceful impact"},
    {"key": "crouchBlock", "title": "Crouching Block", "frames": 12, "fps": 12, "loop": False, "combat": False, "core": False, "tier": "volume", "direction": "East (Right)", "action": "2D fighting game low crouching martial-arts guard block bracing firmly against heavy impact"},
    {"key": "hitStand", "title": "Hit Reaction (Standing)", "frames": 12, "fps": 16, "loop": False, "combat": False, "core": True, "tier": "volume", "direction": "East (Right)", "action": "2D fighting game snappy standing hit recoil flinch with sudden weight shift back"},
    {"key": "hitCrouch", "title": "Hit Reaction (Crouching)", "frames": 12, "fps": 16, "loop": False, "combat": False, "core": False, "tier": "volume", "direction": "East (Right)", "action": "2D fighting game snappy crouching hit recoil flinch"},
    {"key": "hitAirFront", "title": "Hit Reaction (Air - Front Flip)", "frames": 12, "fps": 16, "loop": False, "combat": False, "core": False, "tier": "volume", "direction": "East (Right)", "action": "2D fighting game mid-air hit recoil during front flip"},
    {"key": "hitAirBack", "title": "Hit Reaction (Air - Back Flip)", "frames": 12, "fps": 16, "loop": False, "combat": False, "core": False, "tier": "volume", "direction": "East (Right)", "action": "2D fighting game mid-air hit recoil during back flip"},
    {"key": "hitAir", "title": "Hit Reaction (Air - Standing Jump)", "frames": 12, "fps": 16, "loop": False, "combat": False, "core": False, "tier": "volume", "direction": "East (Right)", "action": "2D fighting game mid-air hit recoil during standing jump"},
    {"key": "knockdown", "title": "Falling to Ground", "frames": 12, "fps": 18, "loop": False, "combat": False, "core": False, "tier": "volume", "direction": "East (Right)", "action": "2D fighting game tumbling fall to the ground with weighty impact bounce"},
    {"key": "ko", "title": "KO Animation", "frames": 12, "fps": 14, "loop": False, "combat": False, "core": True, "tier": "volume", "direction": "East (Right)", "action": "2D fighting game dramatic KO knockdown and resting defeated pose"},
    {"key": "victory", "title": "Celebration / Victory", "frames": 12, "fps": 12, "loop": True, "combat": False, "core": False, "tier": "volume", "direction": "East (Right)", "action": "2D fighting game victory celebration pose and triumphant cheer"},
    {"key": "dashForward", "title": "Dash Forward", "frames": 12, "fps": 16, "loop": False, "combat": False, "core": False, "tier": "volume", "direction": "East (Right)", "action": "2D fighting game explosive low-leaning burst dash forward with speed lines"},
    {"key": "dashBack", "title": "Backdash", "frames": 12, "fps": 16, "loop": False, "combat": False, "core": False, "tier": "volume", "direction": "East (Right)", "action": "2D fighting game quick snappy evasive hop backwards"},
    {"key": "spotDodge", "title": "Standing Dodge", "frames": 12, "fps": 16, "loop": False, "combat": False, "core": False, "tier": "volume", "direction": "East (Right)", "action": "2D fighting game spot dodge / standing sidestep evasion: stays planted in place while smoothly slipping torso and head aside with subtle crisp evade blur/afterimage shimmer, avoiding a strike cleanly, then snapping straight back into balanced combat guard"},
    {"key": "rollDodge", "title": "Rolling Dodge", "frames": 12, "fps": 16, "loop": False, "combat": False, "core": False, "tier": "volume", "direction": "East (Right)", "action": "2D fighting game evasive rolling dodge: drops low into a tight tucked athletic martial-arts shoulder roll forward across the ground with subtle motion blur, smoothly unfolding and popping straight back up into a balanced combat guard stance"},
    {"key": "airDodge", "title": "Air Dodge", "frames": 12, "fps": 16, "loop": False, "combat": False, "core": False, "tier": "volume", "direction": "East (Right)", "action": "2D fighting game mid-air evasive air dodge: airborne fighter snaps into a tight tucked mid-air twist/slip with a crisp invulnerability evade shimmer/afterimage ring, dodging cleanly in mid-air before unfolding back into an airborne combat guard"},
    {"key": "throw", "title": "Throw / Grab", "frames": 12, "fps": 16, "loop": False, "combat": True, "core": True, "tier": "volume", "direction": "East (Right) -> West (Left)", "action": "2D martial-arts fighting game directional shoulder/hip throw: starts facing right (East) reaching forward to clinch and grab, pivots hips sharply mid-throw to hurl the opponent behind them, and finishes in a balanced combat stance facing the opposite direction left (West)"},
    {"key": "wakeup", "title": "Neutral Get-Up", "frames": 12, "fps": 18, "loop": False, "combat": False, "core": False, "tier": "volume", "direction": "East (Right)", "action": "2D fighting game neutral get-up recovery: pushes cleanly off the ground from a knocked-down pose straight back up into a balanced fighting stance (distinct from rollDodge, which covers rolling wake-up)"},
    {"key": "guardBreak", "title": "Guard Break / Dizzy Stun", "frames": 12, "fps": 12, "loop": False, "combat": False, "core": False, "tier": "volume", "direction": "East (Right)", "action": "2D fighting game staggered guard break dizzy stun animation"},
    {"key": "special1", "title": "Special Move (Neutral - Legacy)", "frames": 12, "fps": 16, "loop": False, "combat": True, "core": True, "tier": "volume", "direction": "East (Right)", "action": "2D martial-arts fighting game signature Neutral Special attack: tight centered power gather in place, explosive forward-facing martial-arts burst or projectile release with rooted stance, dramatic impact arc, and sharp recovery—forceful and snappy, never soft or floaty"},
    {"key": "special2", "title": "Special Move (Side - Legacy)", "frames": 12, "fps": 16, "loop": False, "combat": True, "core": True, "tier": "volume", "direction": "East (Right)", "action": "2D martial-arts fighting game signature Side Special attack: deep forward coiled anticipation, blistering horizontal lunging martial-arts strike or blitz thrust driving forward to the right with full body weight, dramatic speed smears, and crisp follow-through"},
    {"key": "specialUp", "title": "Special Move (Up)", "frames": 12, "fps": 16, "loop": False, "combat": True, "core": True, "tier": "volume", "direction": "East (Right)", "action": "2D martial-arts fighting game signature Up Special attack: deep crouched coil launching explosively straight upward into a soaring rising martial-arts uppercut / aerial spinning ascent with blazing upward energy trails and crisp apex recovery"},
    {"key": "specialDown", "title": "Special Move (Down)", "frames": 12, "fps": 16, "loop": False, "combat": True, "core": True, "tier": "volume", "direction": "East (Right)", "action": "2D martial-arts fighting game signature Down Special attack: sudden centered drop or counter-stance slamming downward with a devastating low ground-shattering strike or shockwave counter burst, crisp impact arcs, and sharp stance recovery"},
    {"key": "chargeNeutral", "title": "Charged Smash (Neutral)", "frames": 12, "fps": 14, "loop": False, "combat": True, "core": False, "tier": "volume", "direction": "East (Right)", "action": "Distinct Smash-style Neutral Charged Smash uniquely styled to THIS fighter (NOT a slower copy of jabCombo!): first half deeply coils and visibly STRAINS/FLEXES under tension with clenched jaw, shaking shoulders, and a swelling crackling aura; second half erupts into a heavy over-the-top signature powerhouse burst or multi-hit finisher with huge shockwave rings, speed smears, and sharp recovery"},
    {"key": "chargeFwd", "title": "Charged Smash (Side)", "frames": 12, "fps": 14, "loop": False, "combat": True, "core": True, "tier": "volume", "direction": "East (Right)", "action": "Distinct Smash-style Forward Charged Smash uniquely styled to THIS fighter (NOT a slower copy of sideTilt!): first half plants wide and visibly STRAINS/FLEXES back in extreme coiled wind-up with tense trembling muscles and surging aura; second half detonates into an explosive lunging heavy finisher or multi-hit power blow with dramatic shockwave rings, speed smears, and crisp follow-through"},
    {"key": "chargeUp", "title": "Charged Smash (Up)", "frames": 12, "fps": 14, "loop": False, "combat": True, "core": False, "tier": "volume", "direction": "East (Right)", "action": "Distinct Smash-style Up Charged Smash uniquely styled to THIS fighter (NOT a slower copy of upTilt — e.g. a quick kick tilt vs a spinning multi-hit skyward launcher!): first half crouches tight and visibly STRAINS/FLEXES under pulsing charge tension; second half rockets into an explosive rising heavy or spinning multi-hit anti-air launcher with towering energy arcs, shockwaves, and landing recovery"},
    {"key": "chargeDown", "title": "Charged Smash (Down)", "frames": 12, "fps": 14, "loop": False, "combat": True, "core": False, "tier": "volume", "direction": "East (Right)", "action": "Distinct Smash-style Down Charged Smash uniquely styled to THIS fighter (NOT a slower copy of downTilt!): first half sinks deep and visibly STRAINS/FLEXES gripping the charge with trembling limbs and ground-crackling aura; second half explodes into a devastating double-sided spin, ground-splitting slam, or multi-hit low finisher bursting with shockwaves, sparks, and sharp recovery"},
    {"key": "flyingSpiral", "title": "Flying Spiral", "frames": 12, "fps": 16, "loop": True, "combat": False, "core": False, "tier": "volume", "direction": "East (Right)", "action": "2D fighting game high-impact Flying Spiral knockback launch: heavy impact G-force sends the character airborne HEAD-FIRST into a PERFECTLY HORIZONTAL unconscious spiral (crown of the head leading straight right, strictly parallel to the ground—never diagonal or upright, eyes shut/dazed unconscious expression). BOTH ARMS are completely limp and swept straight back trailing BEHIND them to the LEFT alongside their stretched-out legs from extreme G-force. Their body spins rapidly lengthwise around its horizontal axis like a thrown American football, wrapped in fierce spiralling wind-tunnel rings streaking behind them to the left"},
    # --- v2 Expanded Movement & Mechanic Animations ---
    {"key": "parry", "title": "Standing Parry", "frames": 6, "fps": 18, "loop": False, "combat": False, "core": False, "tier": "volume", "direction": "East (Right)", "action": "2D martial-arts fighting game crisp standing parry deflection: rooted forward stance, razor-sharp forearm swipe deflecting an incoming high/mid strike upward and outward with a crisp neutral-white glint arc, momentary heroic brace hold, and tight snapping return to guard"},
    {"key": "parryLow", "title": "Low Parry", "frames": 6, "fps": 18, "loop": False, "combat": False, "core": False, "tier": "volume", "direction": "East (Right)", "action": "2D martial-arts fighting game crisp crouching low parry deflection: deep grounded knee bend, sharp downward-outward forearm/shin check batting aside a low sweep attack with a bright neutral-white deflect spark, confident brace hold, and instant snap back to low guard"},
    {"key": "taunt", "title": "Taunt", "frames": 10, "fps": 10, "loop": False, "combat": False, "core": False, "tier": "volume", "direction": "East (Right)", "action": "2D fighting game personality taunt: drops combat guard briefly for a cheeky beckoning wave, knuckle-crack, or confident smirk pose dripping with character swagger, holds the expressive gesture clearly, then snaps briskly back into combat guard"},
    {"key": "wakeupAttack", "title": "Wake-Up Attack", "frames": 10, "fps": 16, "loop": False, "combat": True, "core": False, "tier": "volume", "direction": "East (Right)", "action": "2D martial-arts fighting game explosive wake-up reversal attack: springs sharply off the ground from a knocked-down back position into a snappy low spinning sweep or rising kick clearance with crisp motion arcs, immediately planting both feet into balanced guard recovery"},
    {"key": "airBlock", "title": "Air Block", "frames": 6, "fps": 14, "loop": False, "combat": False, "core": False, "tier": "volume", "direction": "East (Right)", "action": "2D fighting game airborne guard block: tucked mid-air defensive shell with both forearms crossed tightly in front of chest/head and knees pulled up, absorbing impact with subtle recoil shimmer while keeping feet and silhouette compact inside the cell"},
    {"key": "pushblock", "title": "Pushblock (Advancing Guard)", "frames": 8, "fps": 16, "loop": False, "combat": False, "core": False, "tier": "volume", "direction": "East (Right)", "action": "2D fighting game pushblock advancing guard: starts in a tight crossed-arm block, then explosively shoves BOTH open palms forward in unison to repel the attacker with a crisp outward force-push shock ripple (subtle neutral-bright pulse) and firmly planted recovery back into guard"},
    {"key": "burst", "title": "Combo Burst", "frames": 8, "fps": 16, "loop": False, "combat": True, "core": False, "tier": "volume", "direction": "East (Right)", "action": "2D fighting game dramatic combo burst escape: starts tightly hunched and bracing, then violently throws arms and chest wide open in a roaring radial shockwave release that blows attackers away on all sides with crisp speed streaks, settling swiftly back to poised guard"},
    {"key": "run", "title": "Sprint / Run Loop", "frames": 8, "fps": 14, "loop": True, "combat": False, "core": False, "tier": "volume", "direction": "East (Right)", "action": "2D fighting game continuous forward sprint run cycle: athletic low forward lean, pumping arms, high knee drive, and crisp alternating ground strides designed to loop seamlessly left-to-right from last frame back to first"},
    {"key": "land", "title": "Jump Landing", "frames": 4, "fps": 14, "loop": False, "combat": False, "core": False, "tier": "volume", "direction": "East (Right)", "action": "2D fighting game crisp jump-landing impact absorption: descending feet contact the baseline, knees bend sharply to cushion weight with slight arm counterbalance, torso rebounds smoothly upright into ready combat guard"},
    {"key": "turnAround", "title": "Turn Around", "frames": 4, "fps": 16, "loop": False, "combat": False, "core": False, "tier": "volume", "direction": "East (Right) -> West (Left)", "action": "2D fighting game snappy pivot turn-around animation: starts facing right (East) in combat guard, pivots swiftly across the hips and feet in a tight grounded spin, and finishes in an identical balanced combat guard facing left (West)"},
    {"key": "otgStomp", "title": "OTG Ground Stomp", "frames": 8, "fps": 16, "loop": False, "combat": True, "core": False, "tier": "volume", "direction": "East (Right)", "action": "2D martial-arts fighting game off-the-ground (OTG) stomp/low axe kick: raises lead knee high with taut torso coil, drives heel ruthlessly straight down onto the ground baseline directly in front of the fighter with crisp downward impact lines and pebble-shock energy, then snaps cleanly back to combat guard"},
    {"key": "special2_part2", "title": "Special Follow-Up (Part 2 - Legacy)", "frames": 12, "fps": 16, "loop": False, "combat": True, "core": False, "tier": "volume", "direction": "East (Right)", "action": "2D martial-arts fighting game legacy Side Special Part 2 follow-up finisher: picks up smoothly from the extended lunging finish of Side Special, pivots hips explosively into a devastating secondary hook/kick/lunge finisher with sharp speed smears, brief heroic hold at peak impact, and crisp recovery back to guard"},
    # --- Smash V2 Expansion (all 4 Air Specials, tilts, dash attack, 3-hit jab, full 5-air kit, 4 directional throws, pummel, movement & bounces) ---
    {"key": "dashAttack", "title": "Dash Attack (Running Lunge)", "frames": 12, "fps": 16, "loop": False, "combat": True, "core": False, "smashV2": True, "tier": "volume", "direction": "East (Right)", "action": "Explosive Smash-style running dash attack uniquely styled to THIS fighter's persona (e.g. lunging shoulder tackle, sliding strike, tripping lunge, or charging burst) exploding out of a sprint with strong forward momentum, crisp impact hold, and snappy skid recovery"},
    {"key": "jabCombo", "title": "3-Hit Neutral Jab Combo", "frames": 12, "fps": 18, "loop": False, "combat": True, "core": False, "smashV2": True, "tier": "volume", "direction": "East (Right)", "action": "Snappy 3-hit Smash-style neutral combo chain (1-2-3 finisher!) styled uniquely to THIS fighter's personality & signature hands/props: quick light starter (F1-4), brisk stepping follow-up (F5-8), and sharp launching finisher (F9-12) recovering to guard"},
    {"key": "sideTilt", "title": "Forward Tilt (Quick Poke)", "frames": 10, "fps": 16, "loop": False, "combat": True, "core": False, "smashV2": True, "tier": "volume", "direction": "East (Right)", "action": "Fast, long-reach Smash-style Forward Tilt poke uniquely matching THIS fighter's body language & tools (horizontal reach straight ahead at chest height, clean snap out, swift retraction back to guard)"},
    {"key": "upTilt", "title": "Up Tilt (Anti-Air Launcher)", "frames": 10, "fps": 16, "loop": False, "combat": True, "core": False, "smashV2": True, "tier": "volume", "direction": "East (Right)", "action": "Snappy Smash-style Up Tilt anti-air juggle starter uniquely styled to THIS fighter: coils low, sweeps/strikes boldly straight upward in a high overhead arc to pop opponents skyward, crisp landing recovery"},
    {"key": "downTilt", "title": "Down Tilt (Low Trip Poke)", "frames": 10, "fps": 16, "loop": False, "combat": True, "core": False, "smashV2": True, "tier": "volume", "direction": "East (Right)", "action": "Quick crouched Smash-style Down Tilt low poke/sweep uniquely styled to THIS fighter: drops low along the turf baseline, shoots a slick ankle-level strike forward to trip opponents into combo follow-ups, snaps back crouched"},
    {"key": "neutralAir", "title": "Neutral Air (NAir)", "frames": 12, "fps": 16, "loop": False, "combat": True, "core": False, "smashV2": True, "tier": "volume", "direction": "East (Right)", "action": "Mid-air Smash-style Neutral Air (NAir) suspended off the ground baseline — uniquely styled to THIS fighter (spinning kick, body check, wide prop twirl, or flying pose) hitting cleanly around the fighter in mid-air with zero ground contact"},
    {"key": "upAir", "title": "Up Air (UAir Juggle)", "frames": 10, "fps": 16, "loop": False, "combat": True, "core": False, "smashV2": True, "tier": "volume", "direction": "East (Right)", "action": "Mid-air Smash-style Up Air (UAir) juggle strike suspended off the ground baseline — uniquely styled to THIS fighter: whips upward overhead (bicycle kick, rising swing, upward burst, or high swipe) to keep launched opponents airborne"},
    {"key": "downAir", "title": "Down Air (DAir Turf Spike)", "frames": 12, "fps": 16, "loop": False, "combat": True, "core": False, "smashV2": True, "tier": "volume", "direction": "East (Right)", "action": "Dramatic mid-air Smash-style Down Air (DAir) meteor spike suspended off the ground baseline — uniquely styled to THIS fighter: coils overhead, then slams both feet, fist, or signature prop straight downward to spike enemies into a huge ground bounce"},
    {"key": "airSpecialNeutral", "title": "Air Special (Neutral)", "frames": 12, "fps": 16, "loop": False, "combat": True, "core": False, "smashV2": True, "tier": "volume", "direction": "East (Right)", "action": "Mid-air version of THIS fighter's Neutral Special suspended cleanly off the ground baseline: distinctly airborne posture, slight aerial recoil/stall, unique signature persona prop/motion matching their Neutral Special"},
    {"key": "airSpecialSide", "title": "Air Special (Side)", "frames": 12, "fps": 16, "loop": False, "combat": True, "core": False, "smashV2": True, "tier": "volume", "direction": "East (Right)", "action": "Mid-air horizontal version of THIS fighter's Side Special suspended off the ground baseline: flying forward lunge/burst/dash-attack version with dynamic air momentum and signature persona flair"},
    {"key": "airSpecialUp", "title": "Air Special (Up Recovery)", "frames": 12, "fps": 16, "loop": False, "combat": True, "core": False, "smashV2": True, "tier": "volume", "direction": "East (Right)", "action": "Explosive mid-air rising Up Special recovery move suspended off the ground baseline: dramatic upward launch/propulsion uniquely matching THIS fighter's persona & signature props, apex pause, and safe descending fall pose"},
    {"key": "airSpecialDown", "title": "Air Special (Down Drop / Stall)", "frames": 12, "fps": 16, "loop": False, "combat": True, "core": False, "smashV2": True, "tier": "volume", "direction": "East (Right)", "action": "Dramatic mid-air Down Special uniquely matching THIS fighter's persona: aerial stall, diving slam, counter stance, or dropping trap/gadget release straight downward while suspended off the ground baseline"},
    {"key": "pummel", "title": "Grab Pummel", "frames": 8, "fps": 18, "loop": False, "combat": True, "core": False, "smashV2": True, "tier": "volume", "direction": "East (Right)", "action": "Solo quick grab-pummel strike (NO second character drawn!): holding an unseen opponent right in front with one hand, delivers a snappy short knee, headbutt, elbow, or signature jab uniquely matching THIS fighter's persona, returning to grabbing hold"},
    {"key": "forwardThrow", "title": "Forward Throw", "frames": 12, "fps": 16, "loop": False, "combat": True, "core": False, "smashV2": True, "tier": "volume", "direction": "East (Right)", "action": "Solo Smash-style Forward Throw (NO second character drawn!): grips an unseen opponent at chest height, leans back to coil, then violently launches/shoves them forward (East) across the arena with persona-specific flair"},
    {"key": "backThrow", "title": "Back Throw", "frames": 12, "fps": 16, "loop": False, "combat": True, "core": False, "smashV2": True, "tier": "volume", "direction": "East (Right) -> West (Left)", "action": "Solo Smash-style Back Throw (NO second character drawn!): grabs an unseen opponent in front, pivots/suplexes sharply backward to hurl them aggressively behind (West), finishing with expressive follow-through"},
    {"key": "upThrow", "title": "Up Throw", "frames": 12, "fps": 16, "loop": False, "combat": True, "core": False, "smashV2": True, "tier": "volume", "direction": "East (Right)", "action": "Solo Smash-style Up Throw (NO second character drawn!): crouches low gripping an unseen opponent, then rockets upright launching them straight up into the sky for an aerial juggle follow-up"},
    {"key": "downThrow", "title": "Down Throw", "frames": 12, "fps": 16, "loop": False, "combat": True, "core": False, "smashV2": True, "tier": "volume", "direction": "East (Right)", "action": "Solo Smash-style Down Throw (NO second character drawn!): hoists an unseen opponent slightly overhead, then slams them ruthlessly straight down onto the ground baseline directly in front to bounce them upward into a combo"},
    {"key": "shieldGrab", "title": "Out-of-Shield Grab", "frames": 8, "fps": 18, "loop": False, "combat": True, "core": False, "smashV2": True, "tier": "volume", "direction": "East (Right)", "action": "Snappy Smash-style Shield Grab (NO second character drawn!): snaps directly out of a tight defensive block stance into a rapid lunging two-handed grab reach straight forward (East), brief hold, and clean retract"},
    {"key": "doubleJump", "title": "Mid-Air Double Jump", "frames": 8, "fps": 16, "loop": False, "combat": False, "core": False, "smashV2": True, "tier": "volume", "direction": "East (Right)", "action": "Crisp Smash-style mid-air double jump suspended cleanly off the ground baseline uniquely styled to THIS fighter (snappy mid-air tuck flip, athletic knee-pump hop, buoyant twirl, or heavy power-hop) with subtle air-ring energy cue at the feet"},
    {"key": "fastFall", "title": "Fast-Fall Drop", "frames": 6, "fps": 16, "loop": True, "combat": False, "core": False, "smashV2": True, "tier": "volume", "direction": "East (Right)", "action": "Focused mid-air fast-fall drop pose suspended off the ground baseline: tucked athletic dive downward with upward-streaming hair/clothes showing crisp falling speed, ready to land instantly into ground combat"},
    {"key": "groundBounce", "title": "Ground Bounce Reaction", "frames": 8, "fps": 16, "loop": False, "combat": False, "core": False, "smashV2": True, "tier": "volume", "direction": "East (Right)", "action": "Dynamic Smash-style turf/ground-bounce hit reaction: slams flat back-first onto the baseline (F1-2), squashes on impact, then springs violently upward off the turf in a dazed tumbling arc (F3-8) setting up juggle combos"},
    {"key": "wallBounce", "title": "Corner Wall Bounce Reaction", "frames": 8, "fps": 16, "loop": False, "combat": False, "core": False, "smashV2": True, "tier": "volume", "direction": "East (Right)", "action": "Dramatic corner wall-bounce hit reaction: splats forcefully back-first against an invisible vertical wall on the right edge (F1-2), brief stunned squash, then rebounds forward into mid-air tumbling helplessly left (F3-8)"},
    # --- Clean Smash V2 Additions & Unambiguous Renamed Keys (keeps legacy keys above intact) ---
    {"key": "grab", "title": "Standing Grab", "frames": 8, "fps": 18, "loop": False, "combat": True, "core": False, "smashV2": True, "tier": "volume", "direction": "East (Right)", "action": "Solo quick standing Smash-style grab reach (NO second character drawn!): steps slightly forward and snaps both hands out at chest height to snatch an unseen opponent, holds taut clinch pose briefly, then retracts cleanly into combat guard"},
    {"key": "chargeHold", "title": "Smash Charge Hold Loop (Straining)", "frames": 6, "fps": 14, "loop": True, "combat": False, "core": False, "smashV2": True, "tier": "volume", "direction": "East (Right)", "action": "Looping Smash-style heavy attack charge-hold stance uniquely styled to THIS fighter: deeply coiled stance visibly STRAINING and FLEXING with clenched jaw, shaking/trembling shoulders and knees, tightening fists/signature prop, and bright pulsing aura radiating outward — seamlessly loops while the player holds the attack button down before unleashing a Charged Smash"},
    {"key": "specialNeutral", "title": "Special Move (Neutral)", "frames": 12, "fps": 16, "loop": False, "combat": True, "core": False, "smashV2": True, "tier": "volume", "direction": "East (Right)", "action": "Signature Smash-style Neutral Special uniquely matching THIS fighter's persona & props (unambiguous replacement for legacy special1/special2): centered coil, crisp signature projectile/burst/ability release with strong visual silhouette, brief impact hold, and sharp recovery to guard"},
    {"key": "specialSide", "title": "Special Move (Side)", "frames": 12, "fps": 16, "loop": False, "combat": True, "core": False, "smashV2": True, "tier": "volume", "direction": "East (Right)", "action": "Signature Smash-style Side Special uniquely matching THIS fighter's persona & props (unambiguous replacement for legacy special1/special2): deep forward wind-up exploding into a blazing horizontal lunge, charge, throw, or sweeping dash move to the right with dramatic speed smears and crisp recovery"},
    {"key": "forwardAir", "title": "Forward Air (FAir)", "frames": 12, "fps": 16, "loop": False, "combat": True, "core": False, "smashV2": True, "tier": "volume", "direction": "East (Right)", "action": "Mid-air Smash-style Forward Air (FAir) suspended cleanly off the ground baseline — uniquely styled to THIS fighter: snappy forward-directed strike/kick/swing (East) with crisp motion arc and athletic aerial recovery (unambiguous replacement for legacy airKickForward)"},
    {"key": "backAir", "title": "Back Air (BAir)", "frames": 12, "fps": 16, "loop": False, "combat": True, "core": False, "smashV2": True, "tier": "volume", "direction": "East (Right)", "action": "Mid-air Smash-style Back Air (BAir) suspended cleanly off the ground baseline — uniquely styled to THIS fighter: explosive backwards-facing kick/mule-kick/reverse swing (West) looking over the shoulder while staying airborne, crisp motion arc, and smooth recovery (unambiguous replacement for legacy airKickBack)"},
    # --- 3 Universal Opponent-Reaction Sheets (reusable for ALL opponent specials via engine VFX overlays) ---
    {"key": "grabbed", "title": "Grabbed / Held (Struggling)", "frames": 6, "fps": 14, "loop": True, "combat": False, "core": False, "smashV2": True, "tier": "volume", "direction": "East (Right)", "action": "Universal solo grabbed/held reaction loop (NO second character drawn!): suspended slightly off the ground clutching at collar/sides with startled wide eyes, kicking feet, and squirming shoulders — cleanly loops while held in Force Hold, Bear Hug, Landing Net, Beam Me Up transporter shimmer, or any Smash grab + pummel"},
    {"key": "dizzy", "title": "Dizzy / Blinded / Stunned", "frames": 8, "fps": 10, "loop": True, "combat": False, "core": False, "smashV2": True, "tier": "volume", "direction": "East (Right)", "action": "Universal dizzy/blinded/stunned reaction loop: swaying woozily on rubbery knees with squinting/blinking hands briefly near eyes, slightly slumped shoulders, and goofy dazed balance recovery — works for Camera Flash, guard breaks, heavy head shots, and stunned states"},
    {"key": "tripped", "title": "Tripped / Slipped", "frames": 8, "fps": 16, "loop": False, "combat": False, "core": False, "smashV2": True, "tier": "volume", "direction": "East (Right)", "action": "Universal tripped/slipped tumble reaction: sudden comical feet-kick-out-from-underneath slip, flailing arms catching air, landing awkwardly on seat/back on the turf baseline with brief startled bounce — works for LEGO bricks, Pantry Slip traps, oil/soap slides, and low trip sweeps"},
]

# Lean, zero-duplicate Smash V2 full-fighter preset (66 sheets + full un-streamlined multi-sheet Ultimate).
# Cuts legacy Street Fighter duplicates (lightPunch, heavyPunch, lightKick, heavyKick, crouchPunch, crouchKick,
# airPunch, throw, hitAirFront, hitAirBack, dashForward, otgStomp, selectIdle, crouchBlock, parryLow, airBlock,
# pushblock, hitCrouch, special2_part2) and replaces ambiguous keys (special1/2, airKickForward/Back) with clean names.
# Intentionally keeps BOTH quick directional tilts AND distinct heavy straining/multi-hit Charged Smash attacks,
# plus 3 universal opponent-reaction sheets (grabbed, dizzy, tripped).
SMASH_V2_PACK_KEYS: List[str] = [
    # Identity & Match Flow (5)
    "idle", "selectConfirm", "intro", "taunt", "victory",
    # Movement & Jumps (12)
    "walkForward", "walkBack", "run", "dashBack", "turnAround",
    "crouch", "jump", "doubleJump", "land", "fastFall", "flipForward", "flipBack",
    # Quick Ground Attacks (5)
    "jabCombo", "dashAttack", "sideTilt", "upTilt", "downTilt",
    # Charged Smash Attacks + Straining Charge Hold Loop (5)
    "chargeHold", "chargeNeutral", "chargeFwd", "chargeUp", "chargeDown",
    # All 5 Aerial Attacks (5)
    "neutralAir", "forwardAir", "backAir", "upAir", "downAir",
    # Ground Specials (4)
    "specialNeutral", "specialSide", "specialUp", "specialDown",
    # Air Specials (4)
    "airSpecialNeutral", "airSpecialSide", "airSpecialUp", "airSpecialDown",
    # Grabs & Directional Throws (7)
    "grab", "shieldGrab", "pummel", "forwardThrow", "backThrow", "upThrow", "downThrow",
    # Defense & Dodges (6)
    "block", "parry", "spotDodge", "rollDodge", "airDodge", "burst",
    # Hit Reactions, Bounces, Universal Reactions & Recovery (13)
    "hitStand", "hitAir", "grabbed", "dizzy", "tripped", "groundBounce", "wallBounce", "knockdown",
    "flyingSpiral", "guardBreak", "wakeup", "wakeupAttack", "ko",
]

AIRBORNE_MOVE_KEYS = frozenset({
    "jump", "doubleJump", "flipForward", "flipBack", "fastFall",
    "neutralAir", "forwardAir", "backAir", "upAir", "downAir",
    "airPunch", "airKickForward", "airKickBack",
    "airSpecialNeutral", "airSpecialSide", "airSpecialUp", "airSpecialDown",
    "airDodge", "airBlock", "hitAir", "hitAirFront", "hitAirBack",
    "grabbed", "groundBounce", "wallBounce", "flyingSpiral",
})

LOW_POSE_MOVE_KEYS = frozenset({
    "crouch", "crouchBlock", "crouchPunch", "crouchKick", "downTilt",
    "rollDodge", "knockdown", "ko", "tripped", "wakeup", "wakeupAttack",
    "flyingSpiral", "hitCrouch", "parryLow", "fastFall",
})

WIDE_OR_TALL_MOVE_KEYS = frozenset({
    "sideTilt", "upTilt", "downTilt", "dashAttack",
    "chargeNeutral", "chargeFwd", "chargeUp", "chargeDown",
    "special1", "special2", "specialNeutral", "specialSide", "specialUp", "specialDown", "special2_part2",
    "airSpecialNeutral", "airSpecialSide", "airSpecialUp", "airSpecialDown",
    "neutralAir", "forwardAir", "backAir", "upAir", "downAir",
    "forwardThrow", "backThrow", "upThrow", "downThrow", "throw",
    "flyingSpiral", "groundBounce", "wallBounce", "burst", "ko", "knockdown", "wakeupAttack", "victory",
})


def is_airborne_move(move_key: str) -> bool:
    return str(move_key or "").strip() in AIRBORNE_MOVE_KEYS


def is_low_pose_move(move_key: str) -> bool:
    return str(move_key or "").strip() in LOW_POSE_MOVE_KEYS


def get_cell_spec_for_move(move_key: str) -> Dict[str, int]:
    """Return padded cell geometry so tall/wide weapon swings never shrink the fighter."""
    if str(move_key or "").strip() in WIDE_OR_TALL_MOVE_KEYS:
        return {"cell_w": 384, "cell_h": 320, "anchor_x": 192, "baseline_y": 288}
    return {"cell_w": 280, "cell_h": 240, "anchor_x": 140, "baseline_y": 224}



# ---------------------------------------------------------------------------
# Authentic Per-Fighter Persona, Fighting-Style & Matchup Profiles
# (Prevents every character feeling like "the same fighter in a different skin"!)
# ---------------------------------------------------------------------------
FIGHTER_PERSONA_PROFILES: Dict[str, Dict[str, str]] = {
    "mat": {
        "archetype": "ALL-ROUNDER",
        "posture": "Relaxed cool-dad ready stance, slightly angled shoulders, playful confident grin, balanced knees.",
        "fightingStyle": "Link-style versatile nerd-dad brawler: flowing green saber arcs, Link-style spinning Up Special tornado with overhead launching flourish, holdable Young Link-style Pokéball bomb you can carry and throw in any direction, Darth Vader Force Hold throw, and an unmistakably fierce steaming Gear 2 power-up state.",
        "signatureProps": "glowing green lightsaber slashes, holdable red-white Pokéball bomb, billowing pink-red Gear 2 steam aura",
        "strengths": "Balanced all-rounder, holdable bomb setups, projectile reflect, spinning recovery tornado, dramatic Gear 2 comeback bursts.",
        "weaknesses": "No extreme armor or top-tier sprint speed; slight recovery on missed heavy saber swings.",
    },
    "paul": {
        "archetype": "ALL-ROUNDER",
        "posture": "Broad-chested boastful jack-of-all-trades dad swagger — Seb's dad with a short temper, fists up proudly, claret-and-blue Aston Villa shirt/scarf flowing.",
        "fightingStyle": "Unstoppable mix-it-all dad energy: old-school wrestling Hulkamania Big Boot (callback to watching wrestling!), roaring travel-loving overstuffed suitcase slams, European Cup overhead catch-and-slam, Panini swap sticker fling, and hot-tempered golf-course scrap swings when provoked (no boring passport stamp!).",
        "signatureProps": "claret-and-blue Aston Villa scarf, bulging holiday suitcase, European Cup trophy, wrestling big boot, short-tempered nine-iron scrap swing",
        "strengths": "Heavy chunk damage, huge big-boot reach, forgiving health, authentic jack-of-all-trades answers combining a bit of every archetype.",
        "weaknesses": "Slower startup and walk speed; bigger hurtbox makes him easier to juggle by fast rushdown.",
    },
    "andrew": {
        "archetype": "ZONER",
        "posture": "Practical steady dad/DIY stance, slightly leaning back eyeing spacing, focused calm expression.",
        "fightingStyle": "Tactical cricket-DIY-and-Star-Trek zoner: snappy cricket-bat straight drive that reflects incoming projectiles back for six, bowled Howzat Bouncer with real bowling footwork, steerable rising wrench-lift anti-air, tuck-and-roll backstep LEGO Spill bricks, and Beam Me Up grab dropping foes onto traps.",
        "signatureProps": "cricket bat reflector, bowled cricket ball, sturdy wrench lift, tiny colorful LEGO bricks",
        "strengths": "Controls space with floor brick traps and projectile reflects, safe mid-long reach, tough durable defense.",
        "weaknesses": "Slow windups up close and sluggish burst mobility when rushed down inside his blind spot.",
    },
    "britt": {
        "archetype": "ZONER",
        "posture": "Poised playful photographer & pop-concert bounce on the balls of her feet, camera slung ready, bright expressive smile, dynamic hair toss.",
        "fightingStyle": "Stage-performer & photographer zoner (NO random ship anchor!): flashing DSLR Camera Flash with mid-air floating stall, spinning gold vinyl/Eras disc boomerang that zips back into her hand (comboed with Bear Hug Toss!), glittering mic-cord/scarf retreat twirl Up Special, and Shake It Off counter slip.",
        "signatureProps": "vintage/DSLR flash camera, sparkling spinning gold vinyl record boomerang, streaming glitter mic-cord/concert scarf",
        "strengths": "Huge stage control, returning vinyl boomerang pressure, floating camera stall, retreat tornado, sneaky counter.",
        "weaknesses": "Lighter health and vulnerable recovery if the vinyl boomerang or flash is dodged at close range.",
    },
    "robin": {
        "archetype": "SPEEDSTER",
        "posture": "Springy restless young striker bouncing constantly on toes, low center of gravity, cheeky grin.",
        "fightingStyle": "Sonic/Pikachu street-football & Hot Wheels dynamo: snappy 3-hit elbow-knee-flick jab, low turf Slide Tackle (diving bounce in mid-air!), quick upward volley tilt vs straining spinning multi-hit Bicycle Kick Up Smash, Hot Wheels Turbo Drift dash/feint (replaces duplicate Rainbow Flick), and double-boot turf spike Down Air.",
        "signatureProps": "red-and-white football touches, turf-skimming slide tackle lean, overhead spinning bicycle kick, blazing Hot Wheels turbo drift spark",
        "strengths": "Blazing speed, tiny hard-to-hit hurtbox, double jump mobility, relentless rushdown & ladder combos.",
        "weaknesses": "Lowest health on the roster, light weight (launches farther on big hits), short poking range.",
    },
    "janice": {
        "archetype": "SPEEDSTER",
        "posture": "Brisk upright no-nonsense glide on her toes, energetic tidy posture, raised chin & sparkling focus.",
        "fightingStyle": "Fox/Zero Suit Samus whirlwind housekeeper-meets-ski-racer: forward-pulling Turbo Vacuum, lightning Ski Slalom horizontal weave/air-glide, true soaring Pinot Cork champagne-rocket Up Special blasting her UP and safely back, crisp low Mop Spin 360° sweep under punches, and surprise Poochon finish.",
        "signatureProps": "turbo hoover suction lunge, twin ski-slalom carving leans, champagne-rocket Pinot cork blast, low sweeping mop arc",
        "strengths": "Slippery horizontal movement, real rocket recovery/escape, huge low sweeps, relentless chip & shield pressure.",
        "weaknesses": "Fragile health bar and vulnerable if caught mid-spin by heavy armor or uppercuts.",
    },
    "dale": {
        "archetype": "POWER TANK",
        "posture": "Heavy wide-legged Millwall angler anchor stance, chin tucked, massive forearms ready to swing.",
        "fightingStyle": "King K. Rool / Bowser unstoppable bruiser & fisherman: dead-rooted armoured 'MILL!!!' Roar, long Fishing Rod Hook that yanks foes flying straight across the stage, giant Landing Net rising scoop Up Special, and Bowser-style Cannonball Dive (ground high-leap slam OR instant mid-air meteor belly-slam!).",
        "signatureProps": "heavy curved fishing rod hook swing, oversized landing net scoop, Bowser-style cannonball belly dive tuck",
        "strengths": "Highest health in the game, monster hit-for-hit damage, armored roar & slams, scary corner kill power.",
        "weaknesses": "Slowest movement, longest recovery windows, huge easy-to-combo hurtbox against agile zoners.",
    },
    "catherine": {
        "archetype": "COMPANION / SUSTAIN",
        "posture": "Light bouncy upright poise with warm protective energy, graceful quick footwork, cheerful determination.",
        "fightingStyle": "Peach/Jigglypuff sprightly sustain fighter tying together her bunny, Irish dance, cleaning gloves & Mercedes F1 Ultimate: bouncy Harvey Hop, skating Marigold Soap Blitz / floaty air glide, multi-hit tapping heel-kick Irish Jig Upper, snappy active Blessed Guard timing-parry dash (not passive standing!), and a slick F1 pit-lane tyre-spin dash attack.",
        "signatureProps": "yellow marigold glove flicks, bubbly soap sweep arcs, rapid Irish-jig heel kicks, sleek Mercedes F1 tyre-spin dash spark",
        "strengths": "Great sustain/guard recovery, active parry heal, projectile reflect, graceful multi-hit anti-air & nimble corner escapes.",
        "weaknesses": "Lower raw single-hit damage; needs multi-hit strings and outplays to close out tanks.",
    },
    "sebastian": {
        "archetype": "PRECISION SNIPER",
        "posture": "Composed poised golfer stance, feet measured square, eyes locked onto the target like lining up a birdie.",
        "fightingStyle": "Sephiroth/Marth pinpoint golf-swing precision: authentic hunched-over proper putting stroke for Putt Shot (NOT kneeling!), iconic fantasy Rangefinder Laser beam with braced recoil back-slide, tall sweeping Pin Flag Wave with lethal tip-sweetspot, snappy back-hop Sand Bunker Blast, and smooth hip-rotated iron swings.",
        "signatureProps": "sleek steel golf club arc, hunched putter stroke, sci-fi fantasy Rangefinder Laser beam, fluttering flagstick tipper",
        "strengths": "Surgical long-range pokes, lethal tip sweet-spot launches, iconic zoning laser & sand spacing.",
        "weaknesses": "Weak when scrambled point-blank inside club range; tight spacing needed for max damage.",
    },
    "amelia": {
        "archetype": "GADGET / TRAP MIXUP",
        "posture": "Perkily bouncing creative-baker stance, leaning playfully forward with mischievous bright smile.",
        "fightingStyle": "Villager/Steve chaotic kitchen-and-salon flair: snappy Rolling-Pin Dash / Whisk Swirl combo starter (replaces slow Flour Bag!), ground push/reflect & mid-air JETPACK Hairdryer Blast propelling her across the stage, steerable helicopter egg-beater Hand Mixer Up Special, and vaulted-somersault Pantry Slip Drop trap.",
        "signatureProps": "rolling pin dash, spinning whisk swirl, salon hairdryer jetpack blast, helicopter hand mixer egg-beaters",
        "strengths": "Tricky slip traps, projectile reflect, expressive jetpack & helicopter aerial mobility.",
        "weaknesses": "Lighter health and modest normal-attack damage if traps miss or get pushed through.",
    },
}


def resolve_persona(
    fighter_id: str,
    *,
    archetype: str = "",
    fighting_style: str = "",
    posture: str = "",
    signature_props: str = "",
    strengths: str = "",
    weaknesses: str = "",
) -> Optional[Dict[str, str]]:
    """Return merged persona profile for built-in fighter IDs or custom CLI overrides."""
    base = dict(FIGHTER_PERSONA_PROFILES.get(str(fighter_id or "").strip().lower(), {}))
    for k, val in (
        ("archetype", archetype),
        ("fightingStyle", fighting_style),
        ("posture", posture),
        ("signatureProps", signature_props),
        ("strengths", strengths),
        ("weaknesses", weaknesses),
    ):
        if str(val or "").strip():
            base[k] = str(val).strip()
    return base or None


# Authentic full multi-sheet Ultimate move specs matching js/data.js (never streamlined into 1 sheet).
# Each runs the full storyboard planner -> sequential 12-cell MAIN sheets -> standalone SUPP VFX sheets.
FIGHTER_ULTIMATE_SPECS: Dict[str, Dict[str, object]] = {
    "mat": {"name": "Duel of the Fates", "desc": "Double-bladed saber walk-down and juggle", "sheets": 3},
    "paul": {"name": "Travelling Light", "desc": "Suspiciously full suitcase barrage and beer barrel", "sheets": 3},
    "andrew": {"name": "Beam Me Up, Blocky", "desc": "LEGO Enterprise phaser sweep and warp finisher", "sheets": 3},
    "britt": {"name": "The Eras Encore", "desc": "Full stadium setlist ending in a guitar smash", "sheets": 3},
    "robin": {"name": "Hot Wheels Stampede", "desc": "Checkered flag calls Twin Mill, Bone Shaker and the Monster Firetruck", "sheets": 3},
    "janice": {"name": "Avalanche Disaster", "desc": "Rolling snowball passes with a surprise Poochon finish", "sheets": 3},
    "dale": {"name": "We're Gonna Need a Bigger Rod", "desc": "Hooks a Great White Shark for a breach, flurry and slam", "sheets": 3},
    "catherine": {"name": "Box, Box! Pit Stop!", "desc": "Mercedes F1 pit stop, tyre volley and launch", "sheets": 3},
    "sebastian": {"name": "FORE! Buggy Blitz", "desc": "Laser lock, golf ball shower and runaway buggy", "sheets": 3},
    "amelia": {"name": "Batter Blitz Comet", "desc": "Pink batter swirl and a giant cake comet", "sheets": 3},
}


def resolve_ultimate_spec(
    fighter_id: str,
    fighter_name: str,
    *,
    name: str = "",
    desc: str = "",
    sheets: int = 0,
) -> Dict[str, object]:
    """Return full multi-sheet Ultimate spec for built-in fighter IDs or custom CLI overrides."""
    base = dict(FIGHTER_ULTIMATE_SPECS.get(str(fighter_id or "").strip().lower(), {}))
    ult_name = str(name or "").strip() or str(base.get("name", f"{fighter_name} Ultimate Finisher"))
    ult_desc = str(desc or "").strip() or str(base.get("desc", f"Cinematic multi-stage signature finisher unique to {fighter_name}"))
    ult_sheets = int(sheets) if int(sheets or 0) > 0 else int(base.get("sheets", 3))
    return {"name": ult_name, "desc": ult_desc, "sheets": max(1, ult_sheets)}


# ---------------------------------------------------------------------------
# Identity, Portrait, VN Bust, Cut-In & Fighter FX Specs
# ---------------------------------------------------------------------------

PORTRAIT_SPEC: Dict[str, object] = {
    "key": "portrait",
    "filename": "portrait.png",
    "size": [256, 256],
    "aspectRatio": "1:1",
    "format": "png",
    "tier": "likeness",
    "transparent": True,
    "description": "256x256 square character-select portrait centered on head and shoulders, facing slightly right (3/4 view).",
}

VN_EXPRESSIONS: List[Dict[str, object]] = [
    {"key": "neutral", "title": "Neutral", "filename": "vn/neutral.webp", "size": [512, 512], "aspectRatio": "1:1", "tier": "likeness", "expression": "calm, focused, composed ready expression with steady confident eyes and relaxed mouth"},
    {"key": "smirk", "title": "Smirk", "filename": "vn/smirk.webp", "size": [512, 512], "aspectRatio": "1:1", "tier": "likeness", "expression": "confident lopsided smirk, raised brow, playful fighting-game swagger"},
    {"key": "angry", "title": "Angry", "filename": "vn/angry.webp", "size": [512, 512], "aspectRatio": "1:1", "tier": "likeness", "expression": "fierce intense scowl, furrowed brows, clenched jaw or shouting battle cry"},
    {"key": "hurt", "title": "Hurt", "filename": "vn/hurt.webp", "size": [512, 512], "aspectRatio": "1:1", "tier": "likeness", "expression": "wincing pained recoil expression, gritted teeth, squeezed eyes or bruised grimace"},
    {"key": "shocked", "title": "Shocked", "filename": "vn/shocked.webp", "size": [512, 512], "aspectRatio": "1:1", "tier": "likeness", "expression": "wide-eyed startled surprise, raised eyebrows, open mouth caught off-guard"},
    {"key": "victory", "title": "Victory", "filename": "vn/victory.webp", "size": [512, 512], "aspectRatio": "1:1", "tier": "likeness", "expression": "triumphant joyful grin, bright beaming eyes, proud victorious chin lift"},
]

CUTIN_SPEC: Dict[str, object] = {
    "key": "cutIn",
    "filename": "cutIn.webp",
    "size": [1024, 320],
    "aspectRatio": "21:9",
    "format": "webp",
    "tier": "likeness",
    "transparent": True,
    "description": "Dynamic heavy-hit / super-move camera pull-in banner cut-in strip showing an intense close-up of the fighter's face and eyes with dramatic comic speed lines.",
}

FX_PROP_TEMPLATE: Dict[str, object] = {
    "keyPrefix": "fx_",
    "tier": "volume",
    "cellWidth": 336,
    "cellHeight": 252,
    "anchorX": 168,
    "baselineY": 242,
    "frames": 12,
    "fps": 16,
    "loop": False,
    "aspectRatio": "16:9",
    "grid": {"cols": 4, "rows": 3},
    "transparent": True,
    "description": "Standalone per-fighter prop or combat VFX sprite sheet (e.g., Dale's sharkHead/sharkFin/sharkTail/sharkHaul/sharkSplash or Paul's fx_cupLift/fx_bigBoot) rendered on solid chroma key with zero main fighter body.",
    "examples": [
        {"fighter": "dale", "keys": ["sharkHead", "sharkFin", "sharkTail", "sharkHaul", "sharkSplash", "fx_roarRings", "fx_energyLine", "fx_armorAura", "fx_cannonSplash"]},
        {"fighter": "paul", "keys": ["fx_bigBoot", "fx_cupLift"]},
    ],
}


# ---------------------------------------------------------------------------
# Global Reusable Shared VFX Pack (assets/sfx/vfx/)
# ---------------------------------------------------------------------------

SHARED_VFX_PACK: List[Dict[str, object]] = [
    {"key": "clashBurst", "title": "Clash Burst", "src": "assets/sfx/vfx/clashBurst.webp", "frames": 8, "fps": 20, "loop": False, "tier": "volume", "tintable": True, "blendMode": "screen", "aspectRatio": "16:9", "action": "explosive star-shaped weapon/fist clash spark bursting symmetrically outward with sharp crisp radial needles, hot white core, and clean neutral silver-white shock rings that tint cleanly with any fighter accent color"},
    {"key": "parryFlash", "title": "Parry Flash", "src": "assets/sfx/vfx/parryFlash.webp", "frames": 6, "fps": 22, "loop": False, "tier": "volume", "tintable": True, "blendMode": "screen", "aspectRatio": "4:3", "action": "razor-sharp diamond-cross parry deflect flash snapping open horizontally and vertically with crisp crystalline flares and bright neutral white/pale-silver sheen, rapidly pinching away cleanly"},
    {"key": "burstRing", "title": "Burst Ring", "src": "assets/sfx/vfx/burstRing.webp", "frames": 8, "fps": 18, "loop": False, "tier": "volume", "tintable": True, "blendMode": "screen", "aspectRatio": "16:9", "action": "expanding radial shockwave ring wave with jagged kinetic comic speed arcs bursting outward from an empty transparent center, bright neutral white-to-silver rim gradient that dissolves cleanly into wisps"},
    {"key": "pushblockWave", "title": "Pushblock Wave", "src": "assets/sfx/vfx/pushblockWave.webp", "frames": 6, "fps": 18, "loop": False, "tier": "volume", "tintable": True, "blendMode": "screen", "aspectRatio": "4:3", "action": "directional crescent force-repel shield wave sweeping left-to-right across the cell with crisp layered concave pressure arcs in bright neutral white/ice-silver, cleanly fading off the leading edge"},
    {"key": "koBurst", "title": "KO Impact Burst", "src": "assets/sfx/vfx/koBurst.webp", "frames": 10, "fps": 18, "loop": False, "tier": "volume", "tintable": True, "blendMode": "screen", "aspectRatio": "16:9", "action": "massive cinematic arcade KO detonation burst: blinding white star core tearing open into thick concentric jagged comic ink shock rings, lightning-sharp radial shards, and dramatic outward dispersal streaks"},
    {"key": "superFlashBanner", "title": "Super Flash Banner", "src": "assets/sfx/vfx/superFlashBanner.webp", "frames": 8, "fps": 20, "loop": False, "tier": "volume", "tintable": True, "blendMode": "screen", "aspectRatio": "16:9", "action": "horizontal high-speed anime/arcade super-activation flash ribbon slicing cleanly across the center of each cell with blazing white horizontal flare lines, tapered diamond glint, and diagonal comic speed streaks"},
    {"key": "menuEmber", "title": "Menu Ember Drift", "src": "assets/sfx/vfx/menuEmber.webp", "frames": 8, "fps": 10, "loop": True, "tier": "volume", "tintable": True, "blendMode": "screen", "aspectRatio": "16:9", "action": "seamless looping cluster of soft glowing floating ember motes and crisp tiny spark flecks rising gently upward in neutral bright white-gold tones, ideal for tinting over title and character-select screens"},
    {"key": "hitSparkLight", "title": "Light Hit Spark", "src": "assets/sfx/vfx/hitSparkLight.webp", "frames": 4, "fps": 24, "loop": False, "tier": "volume", "tintable": True, "blendMode": "screen", "aspectRatio": "16:9", "action": "snappy tight arcade light hit-spark burst: crisp 4-point comic star pop in bright neutral white with tiny outward spark ticks, blooming and vanishing fast across 4 frames"},
    {"key": "hitSparkHeavy", "title": "Heavy Hit Spark", "src": "assets/sfx/vfx/hitSparkHeavy.webp", "frames": 6, "fps": 22, "loop": False, "tier": "volume", "tintable": True, "blendMode": "screen", "aspectRatio": "4:3", "action": "heavy crunching arcade hit-spark explosion: sharp jagged multi-point impact starburst in blinding white core with bold comic ink outer rim ring, flying directional spark shards, and crisp shock ripple"},
    {"key": "lowHpPulse", "title": "Low HP Pulse", "src": "assets/sfx/vfx/lowHpPulse.webp", "frames": 6, "fps": 8, "loop": True, "tier": "volume", "tintable": True, "blendMode": "screen", "aspectRatio": "4:3", "action": "seamless pulsing danger-heartbeat radial ring aura: crisp bright neutral white-silver double-ring pulse expanding gently and fading smoothly back to rest, suitable for tinting red/amber on low-HP fighters or UI frames"},
]


# ---------------------------------------------------------------------------
# Stage Presets & Destructibles
# ---------------------------------------------------------------------------

DESTRUCTIBLE_STATES: Tuple[str, ...] = ("intact", "cracked", "debris")

WIDE_STAGE_PRESETS: Dict[str, Dict[str, object]] = {
    "sheringham": {
        "id": "sheringham",
        "name": "SHERINGHAM",
        "subtitle": "Clock Festival Showdown",
        "worldWidth": 2330,
        "centerX": 1165,
        "stageLeft": 180,
        "stageRight": 2150,
        "floorY": 742,
        "baseZoom": 0.76,
        "accent": "#f59e0b",
        "ambient": "confetti",
        "parallaxStyle": "sheringham",
        "referenceHeight": 720,
        "defaultPrompt": "British seaside Norfolk coastal town festival street with brick flint cottages, clock tower, bunting flags, striped beach huts, and cobblestone promenade",
        "defaultAmbient": "festive bunting flutter, gentle sea breeze, town crier ringing bell, morris dancers swaying, and drifting confetti",
    },
    "dunham_croft": {
        "id": "dunham_croft",
        "name": "DUNHAM CROFT",
        "subtitle": "Halloween Street Showdown",
        "worldWidth": 5760,
        "centerX": 2880,
        "stageLeft": 890,
        "stageRight": 4935,
        "floorY": 650,
        "baseZoom": 1.0,
        "accent": "#a855f7",
        "ambient": "mist",
        "parallaxStyle": "dunham",
        "referenceHeight": 720,
        "defaultPrompt": "Wide British suburban cul-de-sac street at Halloween twilight lined with cozy decorated terraced houses, glowing jack-o-lanterns, cemetery iron gates on the left, wooden roadblock on the right, and damp tarmac lane",
        "defaultAmbient": "flickering porch pumpkins, drifting purple autumn mist, swaying tree branches, and fluttering cobwebs",
    },
    "princess_cays": {
        "id": "princess_cays",
        "name": "PRINCESS CAYS",
        "subtitle": "Tropical Beach Showdown",
        "worldWidth": 5760,
        "centerX": 2880,
        "stageLeft": 560,
        "stageRight": 5200,
        "floorY": 652,
        "baseZoom": 1.0,
        "accent": "#06b6d4",
        "ambient": "spray",
        "parallaxStyle": "beach",
        "referenceHeight": 720,
        "defaultPrompt": "Sun-drenched Caribbean tropical beach boardwalk promenade with turquoise ocean horizon, swaying palm trees, pastel cabanas, left boardwalk karaoke fence, right wooden beach fence, and golden packed sand lane",
        "defaultAmbient": "gentle ocean wave crests, shimmering sea spray, swaying palm fronds, and distant drifting seagulls",
    },
    "custom": {
        "id": "custom",
        "name": "CUSTOM STAGE",
        "subtitle": "Custom Wide Arena",
        "worldWidth": 3840,
        "centerX": 1920,
        "stageLeft": 320,
        "stageRight": 3520,
        "floorY": 650,
        "baseZoom": 1.0,
        "accent": "#f59e0b",
        "ambient": "dust",
        "parallaxStyle": "wide",
        "referenceHeight": 720,
        "defaultPrompt": "Vibrant hand-illustrated 2D arcade fighting game panoramic arena with rich environmental storytelling and clean flat playable floor lane",
        "defaultAmbient": "subtle drifting atmospheric particles and gentle distant motion",
    },
}


# ---------------------------------------------------------------------------
# Helpers & Prompt Builders
# ---------------------------------------------------------------------------

def sanitize_filename(name: str, fallback: str = "Move") -> str:
    cleaned = re.sub(r"\.png$|\.webp$", "", name or "", flags=re.IGNORECASE)
    cleaned = re.sub(r"[^a-zA-Z0-9_-]+", "_", cleaned)
    cleaned = re.sub(r"_+", "_", cleaned).strip("_-")
    return cleaned or fallback


def build_reference_sprite_prompt(name: str, age: str, style: str = DEFAULT_ART_STYLE, extra: str = "") -> str:
    age_info = FIGHTER_AGE_OPTIONS.get(age, FIGHTER_AGE_OPTIONS["adult"])
    return "\n\n".join(filter(None, [
        f"Create ONE single full-body standing 2D fighting game character reference sprite for '{name}' facing right (East) in a relaxed ready combat stance on a completely FLAT SOLID {CHROMA_HEX} BRIGHT MAGENTA chroma-key background (zero shadows, zero text, zero borders, zero magenta glow on the character).",
        f"Art style: {style}.",
        UPLOADED_REFERENCE_FIDELITY_DIRECTIVE,
        str(age_info["directive"]),
        NON_CHIBI_PROPORTION_DIRECTIVE,
        f"Extra notes: {extra.strip()}" if extra.strip() else "",
    ]))


def build_move_sheet_prompt(
    name: str,
    move: Dict[str, object],
    age: str,
    style: str = DEFAULT_ART_STYLE,
    fix_instructions: str = "",
    persona: Optional[Dict[str, str]] = None,
) -> str:
    frames = int(move["frames"])
    grid = get_grid_for_frame_count(frames)
    cols, rows = int(grid["cols"]), int(grid["rows"])
    age_info = FIGHTER_AGE_OPTIONS.get(age, FIGHTER_AGE_OPTIONS["adult"])
    parts = [
        f"Generate a {cols}x{rows} ({frames}-frame) 2D fighting game sprite sheet for '{name}': {move['title']} — {move['action']}.",
        f"Sequence reads STRICTLY left-to-right, top-to-bottom across the {cols} columns and {rows} rows. Facing direction: {move['direction']}.",
        f"Background: completely FLAT SOLID {CHROMA_HEX} BRIGHT MAGENTA chroma-key background with ZERO grid lines, ZERO numbers, ZERO text, ZERO drop shadows, and ZERO magenta glow on the character.",
        f"Art style: {style}.",
        UPLOADED_REFERENCE_FIDELITY_DIRECTIVE,
        str(age_info["directive"]),
        FULL_BODY_LOCKED_CAMERA_DIRECTIVE,
        STRICT_CELL_BOUNDARY_DIRECTIVE.format(cols=cols, rows=rows),
    ]
    if persona:
        lines = ["UNIQUE CHARACTER FIGHTING STYLE & VARIANCE (CRITICAL — DO NOT DRAW GENERIC IDENTICAL KARATE POSES!):"]
        if persona.get("archetype"):
            lines.append(f"- Playstyle Archetype: {persona['archetype']}")
        if persona.get("posture"):
            lines.append(f"- Signature Posture & Energy: {persona['posture']}")
        if persona.get("fightingStyle"):
            lines.append(f"- How '{name}' moves & attacks: {persona['fightingStyle']}")
        if persona.get("signatureProps"):
            lines.append(f"- Signature Props/Motion Flavor (blend subtly when fitting this move): {persona['signatureProps']}")
        if persona.get("strengths") or persona.get("weaknesses"):
            lines.append(f"- Balance Feel: Strengths = {persona.get('strengths', 'n/a')} | Weaknesses = {persona.get('weaknesses', 'n/a')}")
        lines.append(
            f"Adapt THIS specific move ('{move['title']}') so it unmistakably looks like '{name}' — "
            "NOT a generic copy of another fighter in a different outfit!"
        )
        parts.append("\n".join(lines))
    elif move.get("combat"):
        parts.append(MARTIAL_ARTS_COMBAT_DIRECTIVE)
    if fix_instructions.strip():
        parts.append(f"REQUIRED FIX FROM QA REVIEW (CRITICAL): {fix_instructions.strip()}")
    return "\n\n".join(parts)


def build_qa_review_prompt(move: Dict[str, object], has_ref: bool = True) -> str:
    frames = int(move["frames"])
    grid = get_grid_for_frame_count(frames)
    cols, rows = int(grid["cols"]), int(grid["rows"])
    action_text = str(move["action"])
    direction_text = str(move["direction"])
    compare = (
        f'Compare IMAGE 1 (the character reference sprite) against IMAGE 2 (the generated {cols}x{rows}, {frames}-frame sprite sheet for "{action_text}" facing "{direction_text}").'
        if has_ref
        else f'Inspect this generated {cols}x{rows} ({frames}-frame) sprite sheet for "{action_text}" facing "{direction_text}".'
    )
    combat_note = (
        " Do punches/kicks/throws show crisp martial-arts form and forceful snap rather than loose or floaty motion?"
        if move.get("combat")
        else ""
    )
    return f"""You are a strict 2D fighting & game animation QA director.
{compare}

Frames are indexed 1 to {frames} reading STRICTLY left-to-right, top-to-bottom across the {cols}x{rows} grid.

Evaluate:
1. Exact identity, style, clothing & realistic non-chibi proportions: Does every frame identically match the reference character's face/identity, clothing, colors, art style, and realistic body dimensions (NEVER chibi, super-deformed, or oversized head)? Does the animation clearly depict "{action_text}" facing "{direction_text}"?
2. Full-length framing, locked static camera & true BODY scale (IGNORE weapons/props!): Is the character rendered FULL-LENGTH (shoes/feet to top of head) in EVERY cell with ZERO zooming in/out and ZERO camera panning/drift? Compare the fighter's HEAD and TORSO size directly to IMAGE 1 — IGNORING overhead swords, golf clubs, fishing rods, wings, ribbons, or energy bursts. Flag if a weapon/prop caused the person to shrink tiny, OR if a crouch/slide/fall/knockdown pose caused the person to grow giant compared to standing height.
3. Frame order & motion quality: Are all {frames} frames in logical left-to-right, top-to-bottom sequential order without janky jumps, teleporting limbs, or out-of-order poses?{combat_note}
4. Strict cell boundaries & zero overlap: Does every frame stay completely inside its own uniform {cols}x{rows} cell with a clean empty chroma-key gutter around all 4 sides? Reject if any limb, weapon, hair, or effect crosses a cell boundary or overlaps an adjacent frame, or if there are grid lines, numbers, or background clutter.
5. Targeted bad-frame detection: If only specific cells are defective (e.g. clipped limb, mutated face, wrong pose, cropped feet, overlap), list up to 4 worst 1-based frame indices in "badFrames" so single-frame auto-repair can fix just those cells instead of regenerating the entire sheet. Return [] if approved or if the entire sheet is fundamentally broken.

Respond ONLY with valid JSON (no markdown fences):
{{
  "approved": true or false,
  "score": integer 0 to 100,
  "promptMatch": "concise 1-sentence assessment",
  "motionOrderCheck": "concise 1-sentence assessment",
  "issues": ["short issue 1"],
  "fixInstructions": "concise 1-sentence fix instruction or empty string",
  "badFrames": [1-based integer frame indices, up to 4 worst frames, or empty array]
}}"""


def build_single_frame_repair_prompt(
    name: str,
    move: Dict[str, object],
    frame_index: int,
    total_frames: Optional[int] = None,
    age: str = "adult",
    style: str = DEFAULT_ART_STYLE,
    fix_instructions: str = "",
    has_prev: bool = True,
    has_next: bool = True,
) -> str:
    """PostGenStudio-style single-frame repair prompt using ref_sprite + neighbor frames."""
    total = int(total_frames if total_frames is not None else move.get("frames", 12))
    idx = max(1, min(total, int(frame_index)))
    age_info = FIGHTER_AGE_OPTIONS.get(age, FIGHTER_AGE_OPTIONS["adult"])
    ref_lines = ["IMAGE 1 (IDENTITY LOCK): Master reference sprite (_ref_sprite.png) — match face, hair, clothing, colors, linework, and body proportions 1:1."]
    next_slot = 2
    if has_prev:
        ref_lines.append(f"IMAGE {next_slot} (PREVIOUS FRAME {max(1, idx - 1)}/{total}): Exact pose immediately BEFORE the frame you are drawing.")
        next_slot += 1
    if has_next:
        ref_lines.append(f"IMAGE {next_slot} (NEXT FRAME {min(total, idx + 1)}/{total}): Exact pose immediately AFTER the frame you are drawing.")
    neighbor_rule = (
        "Smoothly bridge the motion arc halfway between the PREVIOUS frame and the NEXT frame with crisp martial-arts momentum and zero teleporting limbs."
        if has_prev and has_next
        else (
            "Continue the motion naturally forward from the PREVIOUS frame with coherent momentum and consistent scale."
            if has_prev
            else (
                "Lead naturally into the NEXT frame so the silhouette and momentum transition seamlessly."
                if has_next
                else "Render the key pose accurately matching the move description and master reference sprite."
            )
        )
    )
    parts = [
        f"SINGLE-FRAME REPAIR — Generate ONLY ONE single full-body animation frame: FRAME {idx} OF {total} for '{name}' performing '{move.get('title', move.get('key', 'Move'))}' ({move.get('action', '')}).",
        "REFERENCE IMAGES:\n" + "\n".join(ref_lines),
        f"MOTION CONTINUITY: {neighbor_rule} Facing direction: {move.get('direction', 'East (Right)')}.",
        f"Background: completely FLAT SOLID {CHROMA_HEX} BRIGHT MAGENTA chroma-key background. ONE centered character ONLY — ZERO grid lines, ZERO multi-frame sheets, ZERO numbers, ZERO text, ZERO shadows, ZERO magenta rim glow.",
        f"Art style: {style}.",
        UPLOADED_REFERENCE_FIDELITY_DIRECTIVE,
        str(age_info["directive"]),
        "LOCKED FRAMING: Full head-to-shoes character centered horizontally on the identical ground baseline and scale as the neighbor frame(s), leaving 12-15% empty solid chroma-key margin on ALL four sides.",
    ]
    if move.get("combat"):
        parts.append(MARTIAL_ARTS_COMBAT_DIRECTIVE)
    if fix_instructions.strip():
        parts.append(f"SPECIFIC DEFECT TO FIX IN FRAME {idx}: {fix_instructions.strip()}")
    return "\n\n".join(parts)


def build_portrait_prompt(
    name: str,
    age: str = "adult",
    style: str = DEFAULT_ART_STYLE,
    extra: str = "",
) -> str:
    age_info = FIGHTER_AGE_OPTIONS.get(age, FIGHTER_AGE_OPTIONS["adult"])
    return "\n\n".join(filter(None, [
        f"Create ONE square 256x256 character-select bust portrait (1:1 aspect ratio) for 2D fighting game character '{name}'.",
        "Framing: Tight head-and-shoulders composition centered cleanly in the square frame, facing slightly right (3/4 heroic view) with confident ready arcade expression. Keep subtle clean breathing room above the hair.",
        f"Background: completely FLAT SOLID {CHROMA_HEX} BRIGHT MAGENTA chroma-key background (zero shadows, zero text, zero borders, zero UI badges, zero magenta glow on skin or clothing).",
        f"Art style: {style}.",
        UPLOADED_REFERENCE_FIDELITY_DIRECTIVE,
        str(age_info["directive"]),
        NON_CHIBI_PROPORTION_DIRECTIVE,
        f"Extra notes: {extra.strip()}" if extra.strip() else "",
    ]))


def build_vn_portrait_prompt(
    name: str,
    expression: str = "neutral",
    age: str = "adult",
    style: str = DEFAULT_ART_STYLE,
    extra: str = "",
) -> str:
    expr_map = {str(item["key"]): item for item in VN_EXPRESSIONS}
    expr_info = expr_map.get(expression.strip().lower(), expr_map["neutral"])
    age_info = FIGHTER_AGE_OPTIONS.get(age, FIGHTER_AGE_OPTIONS["adult"])
    return "\n\n".join(filter(None, [
        f"Create ONE chest-up visual-novel dialogue bust portrait (1:1 aspect ratio) for 2D fighting game character '{name}' — EXPRESSION: {expr_info['title'].upper()} ({expr_info['expression']}).",
        "Framing & Pose Lock: Identical chest-up bust crop, camera distance, shoulder angle (slightly right / 3/4 view), outfit, and hair silhouette across all 6 expression variants so swapping expressions feels crisp and locked in dialogue UI.",
        f"Background: completely FLAT SOLID {CHROMA_HEX} BRIGHT MAGENTA chroma-key background (zero speech bubbles, zero borders, zero text, zero magenta rim glow).",
        f"Art style: {style}.",
        UPLOADED_REFERENCE_FIDELITY_DIRECTIVE,
        str(age_info["directive"]),
        NON_CHIBI_PROPORTION_DIRECTIVE,
        f"Extra notes: {extra.strip()}" if extra.strip() else "",
    ]))


def build_cutin_prompt(
    name: str,
    move_name: str = "SUPER",
    age: str = "adult",
    style: str = DEFAULT_ART_STYLE,
    accent_color: str = "#f59e0b",
    extra: str = "",
) -> str:
    age_info = FIGHTER_AGE_OPTIONS.get(age, FIGHTER_AGE_OPTIONS["adult"])
    return "\n\n".join(filter(None, [
        f"Create ONE ultra-dynamic horizontal fighting game heavy-hit / super-move camera pull-in CUT-IN STRIP (21:9 wide banner) for '{name}' unleashing '{move_name}'.",
        f"Composition: Dramatic zoomed-in slanted manga/arcade close-up focusing intensely on '{name}'s fierce determined eyes, brow, and upper face angled toward the right, cutting across sharp diagonal speed lines and comic-ink energy flares accented with {accent_color}.",
        f"Background: Keep open areas outside the character silhouette and sharp speed-streak wedge completely FLAT SOLID {CHROMA_HEX} BRIGHT MAGENTA chroma-key background so the strip composites cleanly across the battle canvas. Zero text, zero letters, zero UI frame borders.",
        f"Art style: {style}.",
        UPLOADED_REFERENCE_FIDELITY_DIRECTIVE,
        str(age_info["directive"]),
        NON_CHIBI_PROPORTION_DIRECTIVE,
        f"Extra notes: {extra.strip()}" if extra.strip() else "",
    ]))


def build_vfx_prompt(
    vfx_spec_or_key: Union[str, Dict[str, object]],
    style: str = DEFAULT_ART_STYLE,
    accent_hint: str = "neutral bright white, silver, and pale highlight tones so the engine can dynamically tint to any fighter accent color",
) -> str:
    if isinstance(vfx_spec_or_key, str):
        vfx_map = {str(item["key"]): item for item in SHARED_VFX_PACK}
        if vfx_spec_or_key not in vfx_map:
            raise KeyError(f"Unknown shared VFX key: {vfx_spec_or_key!r}. Valid keys: {sorted(vfx_map)}")
        spec = vfx_map[vfx_spec_or_key]
    else:
        spec = vfx_spec_or_key
    frames = int(spec["frames"])
    grid = get_grid_for_frame_count(frames)
    cols, rows = int(grid["cols"]), int(grid["rows"])
    loop_note = "Design as a SEAMLESS LOOP where the final frame transitions smoothly back into Frame 1." if spec.get("loop") else "Start small/sharp, peak cleanly mid-sequence, and dissipate completely near the final frame."
    return "\n\n".join([
        f"Generate a {cols}x{rows} ({frames}-frame) standalone 2D arcade fighting game VFX sprite sheet for '{spec.get('title', spec.get('key', 'VFX'))}' — {spec['action']}.",
        f"Color Palette: Use {accent_hint}. Avoid muddy dark grays or magenta hues anywhere in the effect.",
        f"Sequence: Reads STRICTLY left-to-right, top-to-bottom across {cols} columns and {rows} rows. {loop_note}",
        f"ZERO characters, ZERO fighters, ZERO silhouettes, ZERO text, ZERO grid lines, ZERO numbers. Completely FLAT SOLID {CHROMA_HEX} BRIGHT MAGENTA chroma-key background.",
        f"Art style: {style}.",
        STRICT_CELL_BOUNDARY_DIRECTIVE.format(cols=cols, rows=rows),
    ])


def build_fx_prop_prompt(
    fighter_name: str,
    prop_name: str,
    action: str,
    frames: int = 12,
    loop: bool = False,
    style: str = DEFAULT_ART_STYLE,
) -> str:
    grid = get_grid_for_frame_count(frames)
    cols, rows = int(grid["cols"]), int(grid["rows"])
    loop_note = "Seamless looping animation returning smoothly to Frame 1." if loop else "Clean start-to-peak-to-settle sequence."
    return "\n\n".join([
        f"Generate a {cols}x{rows} ({frames}-frame) standalone 2D fighting game PROP/FX sprite sheet belonging to fighter '{fighter_name}' — '{prop_name}': {action}.",
        f"Sequence: STRICTLY left-to-right, top-to-bottom across {cols} columns and {rows} rows. {loop_note}",
        f"Render ONLY the standalone prop/effect with ZERO fighter body, ZERO text, ZERO grid lines, and ZERO numbers on a completely FLAT SOLID {CHROMA_HEX} BRIGHT MAGENTA chroma-key background.",
        f"Art style: {style}.",
        STRICT_CELL_BOUNDARY_DIRECTIVE.format(cols=cols, rows=rows),
    ])


def build_ultimate_planner_prompt(
    ultimate_name: str,
    description: str,
    sheet_count: int = 5,
    character_summary: str = "",
) -> str:
    clamped = max(4, min(6, int(sheet_count)))
    return f"""You are a veteran 2D fighting game animation director & VFX technical artist.
A user wants to create a high-detail ULTIMATE MOVE for their 2D fighter.

USER'S ULTIMATE MOVE DESCRIPTION:
"{description.strip()}"
USER SUGGESTED NAME: "{ultimate_name.strip()}"
{f"CHARACTER CONTEXT: {character_summary.strip()}" if character_summary.strip() else ""}

Design a complete multi-sheet production plan with TWO parts:

PART 1 — MAIN CHARACTER SEQUENTIAL SHEETS (EXACTLY {clamped} SHEETS, 12 CELLS / 4x3 LANDSCAPE EACH = {clamped * 12} FRAMES TOTAL):
- Sheet 1: Opening / Activation / Wind-up
- Sheets 2 to {clamped - 1}: Mid-Attack / Escalation / Climax
- Sheet {clamped}: Finish / Impact Aftermath / Recovery back to combat stance
- Every sheet's "startPose" MUST pick up from the exact "endPose" of the previous sheet.
- Keep the character's cells focused on the character's full-length body, gestures, and immediate hand props—do NOT cram massive external vehicles, distant beams, summons, or full-screen explosions into the character's cells.

PART 2 — SUPPLEMENTARY ASSETS & VFX SHEETS (2 TO 6 STANDALONE 12-FRAME 4x3 SHEETS):
- Extract every distinct non-character prop, construct, projectile, beam, warp flash, or explosion so it can be composited cleanly in post.

Respond ONLY with valid JSON (no markdown fences):
{{
  "ultimateName": "{ultimate_name.strip()}",
  "mainSheets": [
    {{
      "partNumber": 1,
      "phase": "Opening",
      "title": "ShortTitle",
      "startPose": "exact starting pose",
      "endPose": "exact ending pose",
      "prompt": "detailed 12-frame 4x3 action prompt"
    }}
  ],
  "supplements": [
    {{
      "name": "ShortName",
      "assetType": "Prop|Construct|Projectile|Beam|VFX_Overlay|Explosion|Summon",
      "supplementsPart": "Part02_MidAttack",
      "triggerTiming": "Sheet02_Frame04",
      "howItJoins": "Overlay_Above_Character",
      "prompt": "detailed 12-frame 4x3 standalone VFX/prop prompt"
    }}
  ]
}}"""


def build_ultimate_filename(
    ultimate_name: str,
    role: str,
    sequence_order: int,
    total_main_sheets: int,
    phase: str,
    title: str,
    part_number: Optional[int] = None,
    supplements_part: str = "Main",
    trigger_timing: str = "S01F01",
    how_it_joins: str = "Overlay",
) -> str:
    pad = lambda n: f"{int(n):02d}"
    ult_slug = sanitize_filename(ultimate_name, "Ultimate")[:26]
    if role == "main":
        pnum = part_number if part_number is not None else sequence_order
        phase_slug = sanitize_filename(phase, "Phase")[:18]
        title_slug = sanitize_filename(title, f"Part_{pnum}")[:28]
        return f"{pad(sequence_order)}_{ult_slug}_MAIN_Part{pad(pnum)}of{pad(total_main_sheets)}_{phase_slug}_{title_slug}"
    supp_slug = sanitize_filename(title, f"FX_{sequence_order}")[:26]
    for_slug = sanitize_filename(supplements_part, "Main")[:18]
    trig_slug = sanitize_filename(trigger_timing, "S01F01")[:16]
    how_slug = sanitize_filename(how_it_joins, "Overlay")[:22]
    return f"{pad(sequence_order)}_{ult_slug}_SUPP_{supp_slug}_For_{for_slug}_At_{trig_slug}_How_{how_slug}"


PARALLAX_ROLES = [
    ("sky", "Z1 Sky & Horizon Backdrop", False),
    ("far-silhouette", "Z2 Far Silhouette Band", True),
    ("midground-crowd", "Z3 Midground Architecture & Crowd", True),
    ("playable-floor", "Z4 Playable Fighter Floor", True),
    ("foreground-framing", "Z5 Foreground Framing", True),
]


def build_wide_stage_prompt(
    scene_prompt: str,
    preset: str = "custom",
    world_width: Optional[int] = None,
    floor_y: Optional[int] = None,
    ambient_prompt: str = "",
    art_style: str = DEFAULT_ART_STYLE,
    aspect_ratio: str = "21:9",
    layer_role: str = "midground",
    seamless_edges: bool = True,
) -> str:
    """Ultra-wide seamless horizontal band prompt with exact floorY horizon guide."""
    cfg = WIDE_STAGE_PRESETS.get(preset, WIDE_STAGE_PRESETS["custom"])
    w = int(world_width if world_width is not None else cfg["worldWidth"])
    fy = int(floor_y if floor_y is not None else cfg["floorY"])
    ref_h = int(cfg.get("referenceHeight", 720))
    floor_pct = round(min(96, max(55, (fy / max(1, ref_h)) * 100)))
    horizon_pct = max(38, floor_pct - 24)
    ambient_text = ambient_prompt.strip() or str(cfg.get("defaultAmbient", "subtle atmospheric drift"))
    seam_rule = (
        "SEAMLESS HORIZONTAL WRAP: Make the extreme LEFT edge and extreme RIGHT edge share identical sky brightness, ground elevation, curb line, color temperature, and architectural horizon height so the band tiles/scrolls seamlessly left-to-right with zero visible seam."
        if seamless_edges
        else "Keep left and right outer margins naturally composed with clear stage boundaries."
    )
    chroma_rule = (
        "Fill the entire sky cleanly with opaque painted gradient (ZERO magenta chroma)."
        if layer_role == "sky"
        else f"Leave upper open sky above structures cleanly filled with SOLID FLAT {CHROMA_HEX} BRIGHT MAGENTA chroma key when isolating foreground/midground layers, or keep opaque painted backdrop if rendering full stage."
    )
    return "\n\n".join([
        f"Ultra-wide 2D fighting game panoramic stage band ({aspect_ratio}, target worldWidth={w}px, preset={preset}, role={layer_role}) for: {scene_prompt}.",
        f"EXACT FLOOR & HORIZON GUIDE: Place the flat walkable fighter floor lane strictly along the bottom horizontal band corresponding to floorY={fy}px on a {ref_h}px viewport (~{floor_pct}% from top edge). Keep the horizon line level across the entire width at ~{horizon_pct}% from top edge. ZERO camera tilt, ZERO fisheye distortion, strictly orthographic side-scrolling perspective.",
        f"AMBIENT WORLD DETAILS: Include static visual storytelling anchors supporting: {ambient_text}.",
        "PLAYABLE CENTER CLEARANCE: ZERO fighters, ZERO combat effects, ZERO text, ZERO UI, and ZERO tall clutter blocking the center fighting lane.",
        seam_rule,
        chroma_rule,
        f"Art style: {art_style}.",
    ])


def build_ambient_crowd_prompt(
    scene_prompt: str,
    variant: str = "bystander_strip",
    prop_name: str = "spectators",
    frames: int = 8,
    art_style: str = DEFAULT_ART_STYLE,
    ambient_action: str = "cheering gently, waving flags, and bobbing to the atmosphere",
    aspect_ratio: str = "16:9",
) -> str:
    """Builds Sheringham-style bystander/town-crier strips OR Dunham mg_0..2 loop frames."""
    if variant in ("mg_loop", "dunham_mg", "stage_loop"):
        return "\n\n".join([
            f"SEAMLESS AMBIENT STAGE LOOP FRAME ({prop_name}, variant={variant}) for: {scene_prompt}. Aspect ratio: {aspect_ratio}.",
            f"Keep all buildings, ground plane, lamps, horizon line, and camera framing 100% pixel-locked across loop frames (mg_0, mg_1, mg_2).",
            f"Animate ONLY gentle looping ambient elements: {ambient_action}.",
            f"Zero fighters in the playable center, zero text, zero UI. Preserve solid flat {CHROMA_HEX} magenta chroma key only in open sky cutouts.",
            f"Art style: {art_style}.",
        ])
    grid = get_grid_for_frame_count(frames)
    cols, rows = int(grid["cols"]), int(grid["rows"])
    return "\n\n".join([
        f"Generate a {cols}x{rows} ({frames}-frame) seamless looping 2D background bystander/crowd prop strip ('{prop_name}', variant={variant}) for stage: {scene_prompt}.",
        f"Action: Non-chibi background NPC(s) (e.g., Sheringham town crier, morris dancers, festival spectators, or crab/lobster mascot props) performing: {ambient_action}.",
        f"Sequence reads STRICTLY left-to-right, top-to-bottom across {cols} columns and {rows} rows. Frame {frames} must flow seamlessly back into Frame 1.",
        f"Background: completely FLAT SOLID {CHROMA_HEX} BRIGHT MAGENTA chroma-key background. ZERO text, ZERO grid lines, ZERO shadows, ZERO magenta glow.",
        f"Art style: {art_style}.",
        NON_CHIBI_PROPORTION_DIRECTIVE,
        STRICT_CELL_BOUNDARY_DIRECTIVE.format(cols=cols, rows=rows),
    ])


def build_reaction_prop_prompt(
    prop_name: str,
    scene_prompt: str = "",
    art_style: str = DEFAULT_ART_STYLE,
    reaction_hint: str = "rattles, vibrates, and bounces briefly on heavy slams without breaking",
    aspect_ratio: str = "1:1",
) -> str:
    """Background prop that rattles/shakes on heavy hits & knockdowns without breaking."""
    scene_clause = f" Matching world/theme: {scene_prompt}." if scene_prompt.strip() else ""
    return "\n\n".join([
        f"Create ONE crisp standalone 2D fighting game background reaction prop: '{prop_name}'.{scene_clause}",
        f"Gameplay behavior: Purely decorative background prop placed behind the fighter lane that {reaction_hint}. Keep silhouette bold, readable, and grounded on a clean flat bottom base.",
        f"Framing: Centered upright full object with 15% empty margin on all four sides on a completely FLAT SOLID {CHROMA_HEX} BRIGHT MAGENTA chroma-key background (zero floor shadow, zero text, zero borders, zero magenta tint).",
        f"Art style: {art_style}.",
    ])


def build_destructible_prop_prompt(
    prop_name: str,
    state: str = "intact",
    scene_prompt: str = "",
    art_style: str = DEFAULT_ART_STYLE,
    aspect_ratio: str = "1:1",
) -> str:
    """3-state fighter-plane breakable prop (intact | cracked | debris) that resets each round."""
    norm_state = (state or "intact").strip().lower()
    if norm_state not in DESTRUCTIBLE_STATES:
        raise ValueError(f"Invalid destructible state {state!r}. Must be one of {DESTRUCTIBLE_STATES}.")
    state_directives = {
        "intact": (
            "STATE 1 — INTACT: Brand-new, sturdy, undamaged prop sitting upright and centered on its exact ground footprint. "
            "No cracks, no missing pieces, clean readable silhouette."
        ),
        "cracked": (
            "STATE 2 — CRACKED: The EXACT SAME prop in the IDENTICAL position, scale, and base footprint, now heavily damaged "
            "with bold comic fracture lines, dented sides, slight wobble tilt, and chipped splinters—still mostly upright."
        ),
        "debris": (
            "STATE 3 — DEBRIS: The shattered remains of the EXACT SAME prop collapsed flat into broken planks, shards, rubble, "
            "or scattered low fragments sitting along the exact same horizontal ground baseline footprint (low profile so fighters stand cleanly near it)."
        ),
    }
    scene_clause = f" Matching stage theme: {scene_prompt}." if scene_prompt.strip() else ""
    return "\n\n".join([
        f"Create ONE standalone 2D fighting game destructible fighter-plane prop: '{prop_name}' — {norm_state.upper()}.{scene_clause}",
        state_directives[norm_state],
        "FOOTPRINT LOCK: All 3 states (intact, cracked, debris) share the exact same camera distance, horizontal center, lighting angle, and bottom ground baseline so swapping states on impact looks crisp and locked.",
        f"Background: completely FLAT SOLID {CHROMA_HEX} BRIGHT MAGENTA chroma-key background with 15% empty margin on all four sides (zero cast shadow, zero text, zero UI, zero magenta rim glow).",
        f"Art style: {art_style}. Aspect ratio: {aspect_ratio}.",
    ])


def build_depth_layer_prompt(
    role: str,
    scene_prompt: str,
    ambient_prompt: str = "subtle atmospheric drift and gentle crowd reaction",
    art_style: str = DEFAULT_ART_STYLE,
    aspect_ratio: str = "16:9",
) -> str:
    shared = (
        f"2D fighting game parallax stage layer for: {scene_prompt}. "
        f"Art style: {art_style}. Aspect ratio: {aspect_ratio}. "
        "Zero text, zero UI, zero fighters in the playable center."
    )
    if role == "sky":
        return f"{shared}\nLAYER Z1 — SKY & HORIZON BACKDROP (0.05x-0.15x scroll): Opaque painted sky gradient, clouds, sun/moon, and distant horizon glow. Fill the entire canvas cleanly with zero magenta chroma."
    if role == "far-silhouette":
        return f"{shared}\nLAYER Z2 — FAR SILHOUETTE BAND (0.25x-0.4x scroll): Distant mountains, skyline, trees, or landmark silhouettes with cool atmospheric haze and lower contrast. Render ALL empty sky space as SOLID FLAT {CHROMA_HEX} BRIGHT MAGENTA chroma key background. Keep lower 35% simple."
    if role == "midground-crowd":
        return f"{shared}\nLAYER Z3 — MIDGROUND ARCHITECTURE & TIERED CROWD (0.6x-0.85x scroll): Primary backdrop structures plus crisp full-body non-chibi spectators matching: {ambient_prompt}. Render ALL empty sky space above the structures and below the crowd rail as SOLID FLAT {CHROMA_HEX} BRIGHT MAGENTA chroma key background."
    if role == "playable-floor":
        return f"{shared}\nLAYER Z4 — PLAYABLE FIGHTER FLOOR (1.0x LOCKED): Horizontal ground plane positioned strictly in the LOWER 40% of the canvas with subtle perspective tile cues receding toward the top edge. Fill the ENTIRE upper 60% above the floor plane with SOLID FLAT {CHROMA_HEX} BRIGHT MAGENTA chroma key background."
    return f"{shared}\nLAYER Z5 — FOREGROUND FRAMING (1.15x-1.4x scroll): Sparse edge-cropped framing silhouettes at extreme left/right/top/bottom corners only. Leave at least 75% of the center fighting arena open. Fill ALL open central space with SOLID FLAT {CHROMA_HEX} BRIGHT MAGENTA chroma key background."


def build_ambient_copy_prompt(
    role: str,
    frame_number: int,
    total_frames: int,
    scene_prompt: str,
    ambient_prompt: str,
    art_style: str = DEFAULT_ART_STYLE,
    aspect_ratio: str = "16:9",
) -> str:
    is_opaque = role == "sky"
    progress = round(((frame_number - 1) / max(1, total_frames)) * 100)
    bg_rule = (
        "4. Fill the entire sky canvas cleanly with zero borders."
        if is_opaque
        else f"4. CHROMA KEY LOCK: Preserve exact SOLID FLAT {CHROMA_HEX} BRIGHT MAGENTA chroma key background everywhere empty."
    )
    return (
        f"EXACT COPY ANIMATION FRAME {frame_number} OF {total_frames} ({progress}% through seamless loop) "
        f"for the {role} layer of: {scene_prompt}. Art style: {art_style}. Aspect ratio: {aspect_ratio}.\n"
        f"1. Keep camera, framing, horizon line, lighting, and ALL static structures 100% pixel-locked to Reference Image 1 (Frame 1).\n"
        f"2. Animate ONLY subtle ambient/bystander motion: {ambient_prompt}.\n"
        f"{bg_rule}\n"
        f"5. Zero text, zero UI, zero fighters in the play zone."
    )


def build_stage_target_concept_prompt(
    scene_prompt: str,
    world_width: int = 2240,
    floor_y: int = 660,
    ambient_prompt: str = "lively diverse background characters performing everyday scene-relevant activities, tiny comedy moments, and reactive sideline life",
    art_style: str = DEFAULT_ART_STYLE,
    aspect_ratio: str = "21:9",
) -> str:
    """Optimistic full-scene target concept image generated BEFORE splitting layers/crowds."""
    return (
        f"Create an optimistic, finished, full-scene {aspect_ratio} 2D arcade fighting game stage TARGET CONCEPT "
        f"for: {scene_prompt} (worldWidth={world_width}px, playable floorY={floor_y}px on a 720px viewport).\n"
        "PURPOSE: This image is the master visual target used to build all parallax layers, props, and distinct "
        "animated background character strips — AND the final assembled stage will be checked against it for discrepancies.\n"
        "WORLD-BUILDING RULE (CRITICAL — STREET FIGHTER STYLE!):\n"
        "- Do NOT fill the background with passive rows of identical people just staring at the camera clapping!\n"
        f"- Populate the stage with a LIVING, BREATHING WORLD matching: {ambient_prompt}. Give different background "
        "characters distinct everyday activities, hobbies, mini-drills, or light comedic vignettes natural to this exact "
        "location (plus a few who glance over and react with surprise, laughter, or cheers).\n"
        "- Background adults standing just behind the fighting lane MUST be properly scaled (~80–88% of a standing adult fighter's height, "
        "realistic NON-CHIBI proportions — NOT tiny miniatures!), and EVERY person MUST be unique (zero duplicated clones or repeated faces/outfits!).\n"
        "REQUIREMENTS:\n"
        "- Show the complete finished world together: sky & clouds, far skyline/houses/trees, midground architecture, "
        "pitch/ground plane, foreground framing accents, interactive props, and environmental lighting.\n"
        "- Keep the bottom playable fighting lane flat, wide, level, and completely clear of fighters or clutter.\n"
        "- Strictly orthographic side-on fighting game camera (level horizon, zero tilt, zero fisheye).\n"
        f"- Art style: {art_style}. Zero text, zero UI bars, zero watermarks."
    )


def build_stage_ideas_prompt(scene_prompt: str, count: int = 6) -> str:
    """Brainstorm fun, plain-English Street Fighter-style background activities & comedy moments for a new stage."""
    return (
        f"You are a creative fighting-game stage director pitching lively Street Fighter-style background world-building "
        f"ideas for this location: {scene_prompt}.\n"
        f"Propose {count} fun, distinct everyday activities or light comedy moments relevant to this location "
        "(NOT just people standing and clapping!). Mix authentic daily-life tasks with 1–2 playful comedic vignettes, "
        "and include a funny reaction each one does when a big hit or KO shakes the stage.\n"
        "Keep language warm, vivid, and plain English.\n"
        "Return STRICT JSON ONLY:\n"
        "{\n"
        '  "ideas": [\n'
        '    {"id": "short_slug", "title": "Short catchy title", "activity": "Normal looping action", "reaction": "What happens on a big hit/KO"}\n'
        "  ]\n"
        "}"
    )


def build_stage_crowd_plan_prompt(
    scene_prompt: str,
    world_width: int = 2240,
    floor_y: int = 660,
    requested_count: str = "auto",
) -> str:
    """Ask vision QA to derive a limitless dynamic list of distinct living background activity groups from target_concept.webp."""
    count_rule = (
        "Identify EVERY distinct background character or activity vignette visible in the target concept image — "
        "there is NO fixed limit (1, 2, 3, 5, 8+ groups are all fine; include as many distinct groups as needed "
        "to faithfully match the concept image without duplicating anyone!)."
        if str(requested_count).lower() == "auto"
        else f"Plan exactly {int(requested_count)} completely distinct background activity groups matching the target concept image."
    )
    return (
        f"You are a 2D fighting game stage director examining the finished TARGET CONCEPT image for: {scene_prompt}.\n"
        f"World dimensions: worldWidth={world_width}px, playable floorY={floor_y}px (adult fighters stand ~300–320px tall; kid fighters ~238px tall).\n"
        f"{count_rule}\n"
        "CRITICAL RULES:\n"
        "- Give each group a SPECIFIC everyday activity or comedic vignette matching this location (NOT just everyone staring forward clapping!).\n"
        "- Define a lively `reaction` for when a big hit, slam, super, or KO happens nearby (e.g. dropping cones, spilling coffee, jumping in shock, blowing whistle, cheering).\n"
        "- NEVER duplicate the same person, face, or outfit across two groups.\n"
        "- Size every background group realistically in pixels relative to the fighting lane: "
        "adult standing height along the far touchline should be ~220–270px (NOT tiny <160px figurines!).\n"
        "- Give each group a 12-frame loop (`frames`: 12) unless a simple static/prop object fits better.\n"
        "Return STRICT JSON ONLY:\n"
        "{\n"
        '  "crowd_groups": [\n'
        "    {\n"
        '      "id": "unique_slug",\n'
        '      "label": "Short plain name",\n'
        '      "activity": "Specific looping scene activity (not just clapping)",\n'
        '      "reaction": "Playful reaction on big hit/slam/KO",\n'
        '      "description": "Exact distinct people, clothing, hair, props, poses — zero duplicates with other groups",\n'
        '      "xPct": 0.25,\n'
        '      "footYPct": 0.72,\n'
        '      "adultHeightPx": 250,\n'
        '      "frames": 12,\n'
        '      "role": "living_world_activity",\n'
        '      "distinctFrom": ["other_group_ids"]\n'
        "    }\n"
        "  ]\n"
        "}"
    )


def build_stage_compare_prompt(scene_prompt: str) -> str:
    """Compare final assembled stage composite against target_concept.webp for major discrepancies."""
    return (
        "You are a strict 2D fighting game art director comparing TWO images side by side:\n"
        "- Image 1: TARGET CONCEPT (the optimistic finished stage reference).\n"
        "- Image 2: FINAL ASSEMBLED STAGE (the actual stacked layers, background activities, props, and lighting in-game).\n"
        f"Stage: {scene_prompt}.\n"
        "Inspect carefully for MAJOR discrepancies including:\n"
        "1. crowd_scale — background adults/characters too tiny or way too large relative to the goal/architecture/fighters.\n"
        "2. duplicated_crowd — repeated/cloned faces, outfits, or groups appearing twice.\n"
        "3. missing_landmark — major building, tree line, goal, fence, or activity zone missing compared to Image 1.\n"
        "4. style_drift — chibi/cartoon proportions clashing with crisp realistic comic-ink fighter style.\n"
        "5. world_building_variety — background characters reduced to generic forward-facing clapping rows instead of lively scene-relevant activities/vignettes.\n"
        "6. horizon_or_layer_mismatch — floating feet, wrong perspective, cutoffs, magenta halos, or bad layering.\n"
        "7. fighting_lane_clutter — obstacles overlapping the flat bottom fighting strip.\n"
        "Return STRICT JSON ONLY:\n"
        "{\n"
        '  "pass": true,\n'
        '  "score": 88,\n'
        '  "summary": "1-2 plain English sentences.",\n'
        '  "discrepancies": [\n'
        '    {"severity": "major", "area": "crowd_scale", "issue": "...", "fix": "..."}\n'
        "  ]\n"
        "}"
    )


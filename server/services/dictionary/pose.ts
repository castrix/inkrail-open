import { z } from 'zod'

// A shot is one instant, even when a character changes position or clothing
// several times in the same original chapter. This is an illustration plan,
// never a source of new dictionary facts.
export const posePlanSchema=z.object({
  kind:z.enum(['standing','seated','action','inverted']),
  backbend:z.boolean(),
  noseTowards:z.enum(['left','front','right','hidden']),
  pitch:z.enum(['up','level','down','hidden']),
  headRoll:z.enum(['neutral','explicit_action']),
  gaze:z.string().trim().min(1).max(148),
  expression:z.string().trim().min(1).max(160),
  instant:z.string().trim().min(1).max(420),
  headAndSpine:z.string().trim().min(1).max(420),
  supports:z.string().trim().min(1).max(420),
  handsBearingWeight:z.number().int().min(-1).max(12),
  feetBearingWeight:z.number().int().min(-1).max(12),
  gravity:z.string().trim().min(1).max(320),
  camera:z.string().trim().min(1).max(300)
}).strict()
export type PosePlan=z.infer<typeof posePlanSchema>

export const planInstructions=[
  'The quoted excerpt matching the selected skin is the time anchor. Follow its precise action and discard any description of a subsequent moment. Never combine successive movements into a single pose. Compare posture, grips, drawn or sheathed tools, load-bearing contacts, and the current fall of hair with that same instant before finalizing the plan. If airborne, both feet and both hands are unsupported. Explicitly describe where each leg and foot is, including any free leg. Keep both feet inside the frame.',
  'posePlan: choose ONE precise instant from this skin’s original excerpt. If it describes a distinctive action or physical feat depict its actual peak, not a standing version, start, recovery, or aftermath. Do not blend moments. The pose, tools, hair, clothing and setting must coexist at this moment. If no specific pose is established, prefer relaxed standing. Do not turn an everyday gesture or walk into a stunt. For an interaction choose the subject acting alone, for example reaching out before an embrace. Keep the other person outside the frame so the entire subject is visible.',
  'kind=inverted for a head below the shoulders in an inversion, deep backbend, bridge or handstand. Use action for other athletic movement, seated for a seated figure, standing for an ordinary upright subject. instant names the exact moment. headAndSpine traces pelvis, ribs, shoulders, neck, chin, skull and which direction the nose and crown point. supports traces the actual supporting surface and all four limbs separately, including free limbs and load-bearing contact points.',
  'handsBearingWeight and feetBearingWeight are exact counts of supporting hands and supporting feet at the chosen moment. For explicit acrobatics count all grips on the supporting surface. Use -1 if unspecified. gravity describes how loose hair, drapery, straps and objects hang now. camera chooses a lens position with unobstructed limb separation and a legible silhouette. Match poseAndPlace and every other field to that same instant.',
  'backbend means a deep inverted gymnastics bridge. In a side view with hands on the left and supporting toes on the right, the chest is the OUTSIDE of the high arch, face points OUT to screen left, heels and back of skull face inward. Reverse the directions for a mirrored bridge. Never point the inverted nose toward the legs.',
  'Compose the body and action first. Keep the skull balanced on the neck. noseTowards is the turn on the finished canvas from the VIEWER perspective, even upside down. pitch is chin angle relative to the shoulders. headRoll means sideways ear-to-shoulder tilt, independent of yaw and pitch. Use neutral unless a specific physical action requires it. Follow the story over variety. Keep concealment.',
  'For an ordinary first view with no specified direction, prefer a level frontal face. For later views compare previousViews. If the scene allows, vary the turn of the torso, nose direction and gaze according to the immediate subject of attention. A nod lowers the chin, a glance can move only the eyes. Never add sideways tilt to create variety.'
].join(' ')

export function faceDirection(p:PosePlan) {
  const angle=p.noseTowards==='hidden' ? 'Respect the concealment.' : p.noseTowards==='front'
    ? 'Face forward, both ears equally placed, centered chin, pitch '+p.pitch+'.'
    : 'Natural turn toward screen '+p.noseTowards+', pitch '+p.pitch+'. Avoid an exaggerated profile unless the action requires it.'
  return [angle,'Eyes: '+p.gaze,'Expression: '+p.expression,
    p.headRoll==='explicit_action' ? 'Follow the motion with the neck along the spine.' : 'Keep zero sideways head tilt relative to the neck. No cocked head, no ear dipping toward a shoulder or tilted camera.',
    'The identity study supplies only facial geometry and likeness. The pose and framing come from the body. Discard the reference head tilt, eye direction, scale, mood, lighting and pose. Show temporary dirt, blood or injuries only when supported by this moment. Retain documented permanent markings.'].join(' ')
}

export function poseDescription(p:PosePlan) {
  return [p.instant,p.headAndSpine,p.supports,p.gravity,p.camera,faceDirection(p)].join(' ')
}

export function motionDirection(p:PosePlan) {
  return [
    'Illustrate this exact instant in ONE continuous full-body scene. Fit the whole silhouette, head to boots including the supporting surface, on a vertical canvas. This is a full-figure action study, not a standing fashion portrait.',
    poseDescription(p),
    'Compose the spine and weight-bearing contacts first. Use a clear lateral silhouette with just enough obliqueness to separate both arms and both legs, with natural foreshortening. Preserve this character’s actual limb and torso lengths. Keep all joints anatomically connected. No extra hand or duplicated limb.',
    p.kind==='inverted' ? 'Keep the head INVERTED as a physical continuation of the spine. Show a continuous visible neck from between the shoulders into the base of the skull. The crown is below the chin, eyes below the mouth in canvas coordinates. A natural inverted side profile is ideal, even partially obscured. Never twist the face upright or turn it to address the viewer. Gravity pulls loose hair and cloth toward the floor, regardless of the orientation of the head.' : '',
    p.backbend ? 'This is a BACKBEND like a one-legged yoga wheel, chest facing up toward the ceiling, back facing down inside the arch. Follow the outside of the arch from the breastbone through the extended throat and chin into the upside-down face. The nose points OUTSIDE the arch toward the hands and away from the planted toes. The back of the head faces the legs. The performer cannot see their knee. Keep the facial profile clear at the outer edge of the upper arms.' : '',
    'The face crop identifies the person ONLY. Never copy its camera angle, scale or expression. Prioritize joint alignment, contact and balance over eye contact and facial detail. Match this exact instant even if other descriptions refer to adjacent moments.'
  ].filter(Boolean).join(' ')
}

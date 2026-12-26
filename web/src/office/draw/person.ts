// A whole person. A pose says where the hip, hands and feet are; elbows and
// knees are calculated.
import { clothes, hasShortSleeves, sleeveColor, torsoColor } from './clothes'
import { head, type Face } from './head'
import type { Look } from './look'
import { shade, type Pen, type Point } from './pen'

export interface Pose extends Omit<Face, 'facing'> {
  hip: Point
  lean?: number // radians, positive is to the right
  facing?: number // -1 left, 0 at the viewer, 1 right
  handL: Point
  handR: Point
  footL: Point
  footR: Point
  toe?: number // turn of the shoes
  knee?: 1 | -1 // which way the knees bend
  elbows?: readonly [number, number]
  headX?: number
  headY?: number
  hold?: () => void // drawn under the front arm
  front?: () => void // drawn over everything
}

const TORSO = 24
const ARM = 13.5
const LEG = 16

// bend finds the joint between a and b for two bones of the given length.
function bend(a: Point, b: Point, bone: number, side: number): Point {
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const d = Math.min(bone * 2 - 0.05, Math.max(0.1, Math.hypot(dx, dy)))
  const angle = Math.atan2(dy, dx) + side * Math.acos(Math.min(1, d / (2 * bone)))
  return [a[0] + Math.cos(angle) * bone, a[1] + Math.sin(angle) * bone]
}

export function person(p: Pen, look: Look, pose: Pose, t: number, flip = 1): void {
  const { hip } = pose
  const lean = pose.lean ?? 0
  const k = pose.facing ?? 0
  const sin = Math.sin(lean)
  const cos = Math.cos(lean)
  const shoulder: Point = [hip[0] + sin * TORSO, hip[1] - cos * TORSO]
  const shoulderW = 6.5 * (1 - Math.abs(k) * 0.45)
  const hipW = 5 * (1 - Math.abs(k) * 0.4)
  const knee = pose.knee ?? (k < 0 ? 1 : -1)
  const elbows = pose.elbows ?? [-1, 1]
  const sleeve = sleeveColor(look)
  const side = Math.sign(k)

  const arm = (offset: number, hand: Point, bendSide: number, color: string) => {
    const from: Point = [shoulder[0] + offset, shoulder[1] + 4]
    const elbow = bend(from, hand, ARM, bendSide)
    p.line([from, elbow, hand], color, 8.6)
    if (hasShortSleeves(look)) p.line([elbow, hand], look.skin, 7.2)
    p.oval(hand[0], hand[1], 4.7, 4.7, look.skin)
  }
  const leg = (offset: number, foot: Point, color: string) => {
    const from: Point = [hip[0] + offset, hip[1]]
    const joint = bend(from, [foot[0], foot[1] - 3], LEG, knee)
    const ankle: Point = [foot[0], foot[1] - 4]
    p.line([from, joint, ankle], color, 10)
    if (look.outfit === 'dress' && look.hair !== 'hijab') p.line([joint, ankle], look.skin, 8)
    p.group(() => {
      p.c.translate(foot[0], foot[1])
      p.c.rotate(pose.toe ?? 0)
      const x = k < 0 ? -9 : -5
      p.box(x, -6.5, 14, 7, 3.4, '#f3f0ea')
      p.box(x, -1.6, 14, 1.8, 0.9, '#c9c4ba')
    })
  }

  // Seen from the side the left arm is behind the body.
  if (k !== 0) arm(shoulderW * side, pose.handL, side * elbows[1], shade(sleeve, 0.76))
  leg(-hipW, pose.footL, shade(look.pants, 0.8))
  p.line([[hip[0], hip[1] - 1], [hip[0] + sin * 3, hip[1] - 4]], look.pants, 22)
  p.line([[hip[0] + sin * 6, hip[1] - cos * 8], [hip[0] + sin * 18, hip[1] - cos * 17]], torsoColor(look), 23)
  leg(hipW, pose.footR, look.pants)
  clothes(p, look, hip, lean, k, flip)
  head(
    p,
    look,
    shoulder[0] + sin * 19 + (pose.headX ?? 0),
    shoulder[1] - cos * 17 + (pose.headY ?? 0),
    { ...pose, facing: k },
    t,
  )
  const front = shade(sleeve, 0.9)
  if (k === 0) arm(-shoulderW - 3, pose.handL, -elbows[0], front)
  pose.hold?.()
  if (k === 0) arm(shoulderW + 3, pose.handR, elbows[0], front)
  else arm(-shoulderW * side, pose.handR, side * elbows[1], front)
  pose.front?.()
}

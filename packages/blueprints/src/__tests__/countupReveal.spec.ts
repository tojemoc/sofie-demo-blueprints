import { beforeEach, describe, expect, it } from 'vitest'

import { TSR } from '@sofie-automation/blueprints-integration'

import { CameraProps, PartProps, PartType, SegmentProps, SegmentType } from '../base/showstyle/definitions/index.js'
import {
	beginCountupRevealGeneration,
	createCountupRevealClaim,
	createCountupRevealPiece,
	delayCountupRevealToWipeEnd,
	getCountupRevealClaimForGeneration,
	resetCountupRevealGenerationForTests,
	retimeCountupRevealPieceForShowClock,
} from '../base/showstyle/helpers/countupReveal.js'
import { getHeadlineSfxVolume } from '../base/showstyle/helpers/headlineSfx.js'
import { createLookSlotSequence } from '../base/showstyle/helpers/pgmLook.js'
import { generateCameraPart, partUsesDoubleBoxCamera } from '../base/showstyle/part-adapters/camera.js'
import { generateParts } from '../base/showstyle/part-adapters/index.js'
import { SourceType, VisionMixerDevice } from '../base/studio/helpers/config.js'
import { CasparCGLayers } from '../base/studio/layers.js'
import { PartContext } from '../common/context.js'
import { ObjectType } from '../common/definitions/objects.js'
import { hybridCasparConfig, mockSegmentContext } from './helpers/smokeRundownIngest.js'

describe('countupReveal claim', () => {
	beforeEach(() => {
		resetCountupRevealGenerationForTests()
	})

	it('delayCountupRevealToWipeCut preloads hidden and reveals the HTML template at the cover cut', () => {
		const ctx = new PartContext(mockSegmentContext(), 'part-db-1')
		const reveal = createCountupRevealPiece(ctx, hybridCasparConfig, 'part-db-1')
		expect(reveal.enable).toEqual({ start: 0 })
		delayCountupRevealToWipeEnd([reveal], 380, hybridCasparConfig)
		expect(reveal.enable).toEqual({ start: 0 })
		const tl = reveal.content.timelineObjects?.[0]
		const content = tl?.content as TSR.TimelineContentCCGTemplate
		expect(content.type).toBe(TSR.TimelineContentTypeCasparCg.TEMPLATE)
		expect(content.name).toBe('gfx/logo-counter')
		expect(content.data).toMatchObject({ hidden: true, showCounter: false })
		expect(tl?.keyframes?.[0]?.enable).toEqual({ start: 380 })
		expect(tl?.keyframes?.[0]?.content).toMatchObject({ data: { hidden: false, showCounter: false } })
		expect(tl?.keyframes?.[1]?.enable).toEqual({ start: 100380 })
		expect(tl?.keyframes?.[1]?.content).toMatchObject({ data: { seconds: 100, showCounter: true } })
		delayCountupRevealToWipeEnd([reveal], 1100, hybridCasparConfig)
		expect(reveal.enable).toEqual({ start: 0 })
		expect(reveal.content.timelineObjects?.[0]?.keyframes?.[0]?.enable).toEqual({ start: 1100 })
		expect(reveal.content.timelineObjects?.[0]?.keyframes?.[1]?.enable).toEqual({ start: 101100 })
	})

	it('allows one reveal per generation per rundownId, again after a new generation', () => {
		const rundownId = 'spravy-v3-smoke'

		const generation1 = createCountupRevealClaim()
		expect(generation1.claim(rundownId)).toBe(true)
		expect(generation1.isRevealed(rundownId)).toBe(true)
		expect(generation1.claim(rundownId)).toBe(false)

		const generation2 = createCountupRevealClaim()
		expect(generation2.claim(rundownId)).toBe(true)
		expect(generation2.claim(rundownId)).toBe(false)
	})

	it('reuses one claim instance across segments in the same rundown generation', () => {
		const rundownId = 'spravy-v3-smoke'
		beginCountupRevealGeneration(rundownId)

		const claimFromSeg1 = getCountupRevealClaimForGeneration(rundownId)
		const claimFromSeg2 = getCountupRevealClaimForGeneration(rundownId)

		expect(claimFromSeg1).toBe(claimFromSeg2)
		expect(claimFromSeg1.claim(rundownId)).toBe(true)
		expect(claimFromSeg2.claim(rundownId)).toBe(false)
	})

	it('adds exactly one reveal piece per generation across two DoubleBox parts in one segment', () => {
		const segmentContext = mockSegmentContext()
		const doubleBoxPart = (externalId: string): PartProps<CameraProps> => ({
			type: PartType.Camera,
			rawType: 'DoubleBox',
			rawTitle: externalId,
			payload: {
				externalId,
				name: externalId,
				script: '',
				input: { id: 1, type: SourceType.Camera },
				duration: 8000,
			},
			objects: [
				{
					id: `ilu-${externalId}`,
					objectType: ObjectType.Graphic,
					clipName: 'gfx/doublebox-ilu',
					objectTime: 0,
					duration: 8000,
					isAdlib: false,
					attributes: { iluFile: 'clips/test.mp4' },
				},
			],
		})

		const db1 = doubleBoxPart('part-db-1')
		const db2 = doubleBoxPart('part-db-2')
		expect(partUsesDoubleBoxCamera(db1)).toBe(true)

		beginCountupRevealGeneration('spravy-v3-smoke')
		const generation1 = getCountupRevealClaimForGeneration('spravy-v3-smoke')
		const ctx1 = new PartContext(segmentContext, db1.payload.externalId)
		const first = generateCameraPart(ctx1, db1, generation1)
		const second = generateCameraPart(new PartContext(segmentContext, db2.payload.externalId), db2, generation1)

		const revealPieces = (pieces: { externalId: string }[]) =>
			pieces.filter((piece) => piece.externalId.endsWith('_countup_reveal'))

		expect(revealPieces(first.pieces)).toHaveLength(1)
		expect(revealPieces(second.pieces)).toHaveLength(0)

		beginCountupRevealGeneration('spravy-v3-smoke')
		const generation2 = getCountupRevealClaimForGeneration('spravy-v3-smoke')
		const regen = generateCameraPart(new PartContext(segmentContext, db1.payload.externalId), db1, generation2)
		expect(revealPieces(regen.pieces)).toHaveLength(1)
	})

	it('adds exactly one reveal across DoubleBox parts in separate segments', () => {
		const rundownId = 'spravy-v3-smoke'
		const segmentContext = mockSegmentContext()
		const doubleBoxPart = (externalId: string): PartProps<CameraProps> => ({
			type: PartType.Camera,
			rawType: 'DoubleBox',
			rawTitle: externalId,
			payload: {
				externalId,
				name: externalId,
				script: '',
				input: { id: 1, type: SourceType.Camera },
				duration: 8000,
			},
			objects: [
				{
					id: `ilu-${externalId}`,
					objectType: ObjectType.Graphic,
					clipName: 'gfx/doublebox-ilu',
					objectTime: 0,
					duration: 8000,
					isAdlib: false,
					attributes: { iluFile: 'clips/test.mp4' },
				},
			],
		})

		beginCountupRevealGeneration(rundownId)
		const sharedClaim = getCountupRevealClaimForGeneration(rundownId)

		const seg1Db = doubleBoxPart('part-seg-1-db')
		const seg2Db = doubleBoxPart('part-seg-2-db')

		const revealPieces = (pieces: { externalId: string }[]) =>
			pieces.filter((piece) => piece.externalId.endsWith('_countup_reveal'))

		const firstSegment = generateCameraPart(
			new PartContext(segmentContext, seg1Db.payload.externalId),
			seg1Db,
			sharedClaim
		)
		const secondSegmentClaim = getCountupRevealClaimForGeneration(rundownId)
		const secondSegment = generateCameraPart(
			new PartContext(segmentContext, seg2Db.payload.externalId),
			seg2Db,
			secondSegmentClaim
		)

		expect(secondSegmentClaim).toBe(sharedClaim)
		expect(revealPieces(firstSegment.pieces)).toHaveLength(1)
		expect(revealPieces(secondSegment.pieces)).toHaveLength(0)

		beginCountupRevealGeneration(rundownId)
		const regenClaim = getCountupRevealClaimForGeneration(rundownId)
		const regen = generateCameraPart(new PartContext(segmentContext, seg1Db.payload.externalId), seg1Db, regenClaim)
		expect(revealPieces(regen.pieces)).toHaveLength(1)
	})

	it('re-emits the reveal when its owning segment regenerates, but never in later segments', () => {
		const doubleBoxPart = (externalId: string, floated = false): PartProps<CameraProps> => ({
			type: PartType.Camera,
			rawType: 'DoubleBox',
			rawTitle: externalId,
			payload: {
				externalId,
				name: externalId,
				script: '',
				input: { id: 1, type: SourceType.Camera },
				duration: 8000,
				...(floated ? { float: true } : {}),
			},
			objects: [
				{
					id: `ilu-${externalId}`,
					objectType: ObjectType.Graphic,
					clipName: 'gfx/doublebox-ilu',
					objectTime: 0,
					duration: 8000,
					isAdlib: false,
					attributes: { iluFile: 'clips/test.mp4' },
				},
			],
		})
		const segment = (
			segmentId: string,
			partId: string,
			floatFirst = false,
			withExternalId = true
		): SegmentProps => ({
			type: SegmentType.STORY,
			payload: { name: segmentId, ...(withExternalId ? { externalId: segmentId } : {}) },
			parts: [doubleBoxPart(partId, floatFirst), ...(floatFirst ? [] : [doubleBoxPart(`${partId}-second`)])],
		})
		const revealPieces = (pieces: { externalId: string }[]) =>
			pieces.filter((piece) => piece.externalId.endsWith('_countup_reveal'))
		const claim = createCountupRevealClaim()
		const context = mockSegmentContext()

		const floatedFirst = generateParts(
			context,
			segment('seg-floated', 'part-floated', true),
			claim,
			createLookSlotSequence()
		)
		expect(floatedFirst.parts).toHaveLength(1)
		expect(revealPieces(floatedFirst.parts[0].pieces)).toHaveLength(0)

		const first = generateParts(context, segment('seg-owner', 'part-owner'), claim, createLookSlotSequence())
		expect(revealPieces(first.parts[0].pieces)).toHaveLength(1)
		expect(revealPieces(first.parts[1].pieces)).toHaveLength(0)

		const later = generateParts(context, segment('seg-later', 'part-later'), claim, createLookSlotSequence())
		expect(revealPieces(later.parts[0].pieces)).toHaveLength(0)

		const regenerated = generateParts(context, segment('seg-owner', 'part-owner'), claim, createLookSlotSequence())
		expect(revealPieces(regenerated.parts[0].pieces)).toHaveLength(1)
		expect(revealPieces(regenerated.parts[1].pieces)).toHaveLength(0)

		const stillLater = generateParts(
			context,
			segment('seg-still-later', 'part-still-later'),
			claim,
			createLookSlotSequence()
		)
		expect(revealPieces(stillLater.parts[0].pieces)).toHaveLength(0)

		const noExternalIdClaim = createCountupRevealClaim()
		const noExternalIdSegment = () => segment('seg-no-external-id', 'part-no-external-id', false, false)
		const noExternalIdFirst = generateParts(
			context,
			noExternalIdSegment(),
			noExternalIdClaim,
			createLookSlotSequence()
		)
		const noExternalIdRegenerated = generateParts(
			context,
			noExternalIdSegment(),
			noExternalIdClaim,
			createLookSlotSequence()
		)
		expect(revealPieces(noExternalIdFirst.parts[0].pieces)).toHaveLength(1)
		expect(revealPieces(noExternalIdRegenerated.parts[0].pieces)).toHaveLength(1)
	})

	it('retimes milestone keyframes and counting ticks around the first-Take show clock', () => {
		const ctx = new PartContext(mockSegmentContext(), 'part-db-1')
		const reveal = createCountupRevealPiece(ctx, hybridCasparConfig, 'part-db-1')
		delayCountupRevealToWipeEnd([reveal], 2500, hybridCasparConfig)

		const retimed = retimeCountupRevealPieceForShowClock(reveal, hybridCasparConfig, 38770)
		const tl = retimed.content.timelineObjects?.find((obj) => obj.layer === CasparCGLayers.CasparCGGraphicsLogo)
		const starts = (tl?.keyframes ?? []).map((keyframe) => (keyframe.enable as { start: number }).start)
		expect(starts).toEqual([2500, 61230, 161230, 261230])
		expect(tl?.keyframes?.[1]?.content).toMatchObject({ data: { seconds: 100, showCounter: true } })

		const tickStarts = (retimed.content.timelineObjects ?? [])
			.filter((obj) => obj.layer === CasparCGLayers.CasparCGAudioTickPgm)
			.map((obj) => (obj.enable as { start: number }).start)
		expect(tickStarts).toEqual([61230, 161230, 261230])
		expect(
			(reveal.content.timelineObjects?.[0]?.keyframes ?? []).map((kf) => (kf.enable as { start: number }).start)
		).toEqual([2500, 102500, 202500, 302500])
	})

	it('omits milestones already missed before the logo reveal instead of showing them late', () => {
		const ctx = new PartContext(mockSegmentContext(), 'part-db-1')
		const reveal = createCountupRevealPiece(ctx, hybridCasparConfig, 'part-db-1')
		delayCountupRevealToWipeEnd([reveal], 2500, hybridCasparConfig)

		const retimed = retimeCountupRevealPieceForShowClock(reveal, hybridCasparConfig, 99000)
		const tl = retimed.content.timelineObjects?.find((obj) => obj.layer === CasparCGLayers.CasparCGGraphicsLogo)
		const milestoneKeyframes = (tl?.keyframes ?? []).filter((keyframe) =>
			Number.isFinite((keyframe.content as TSR.TimelineContentCCGTemplate).data?.seconds)
		)
		expect(milestoneKeyframes.map((keyframe) => (keyframe.enable as { start: number }).start)).toEqual([
			101000, 201000,
		])
		expect(
			milestoneKeyframes.map((keyframe) => (keyframe.content as TSR.TimelineContentCCGTemplate).data?.seconds)
		).toEqual([200, 300])
		const tickCount = (retimed.content.timelineObjects ?? []).filter(
			(obj) => obj.layer === CasparCGLayers.CasparCGAudioTickPgm
		).length
		expect(tickCount).toBe(2)
	})

	it('keeps the counter hidden at a 150 s reveal until the first future milestone', () => {
		const ctx = new PartContext(mockSegmentContext(), 'part-db-1')
		const reveal = createCountupRevealPiece(ctx, hybridCasparConfig, 'part-db-1')
		delayCountupRevealToWipeEnd([reveal], 2500, hybridCasparConfig)

		const retimed = retimeCountupRevealPieceForShowClock(reveal, hybridCasparConfig, 150000)
		const tl = retimed.content.timelineObjects?.find((obj) => obj.layer === CasparCGLayers.CasparCGGraphicsLogo)
		const keyframes = tl?.keyframes ?? []
		const revealData = keyframes[0]?.content as TSR.TimelineContentCCGTemplate
		expect(revealData.data).toMatchObject({ hidden: false, showCounter: false })
		expect(revealData.data?.seconds).toBeUndefined()
		expect(keyframes.map((keyframe) => (keyframe.enable as { start: number }).start)).toEqual([2500, 50000, 150000])
		expect(
			keyframes.slice(1).map((keyframe) => (keyframe.content as TSR.TimelineContentCCGTemplate).data?.seconds)
		).toEqual([200, 300])
		const tickStarts = (retimed.content.timelineObjects ?? [])
			.filter((obj) => obj.layer === CasparCGLayers.CasparCGAudioTickPgm)
			.map((obj) => (obj.enable as { start: number }).start)
		expect(tickStarts).toEqual([50000, 150000])
	})

	it('preserves an already-fired milestone while correcting future milestones on air', () => {
		const ctx = new PartContext(mockSegmentContext(), 'part-db-1')
		const reveal = createCountupRevealPiece(ctx, hybridCasparConfig, 'part-db-1')
		const predicted = retimeCountupRevealPieceForShowClock(reveal, hybridCasparConfig, 99800)
		const corrected = retimeCountupRevealPieceForShowClock(predicted, hybridCasparConfig, 99700, {
			preserveScheduledThroughMs: 350,
			changeDeadbandMs: 40,
		})

		const tl = corrected.content.timelineObjects?.find((obj) => obj.layer === CasparCGLayers.CasparCGGraphicsLogo)
		const milestones = (tl?.keyframes ?? [])
			.map((keyframe) => ({
				start: (keyframe.enable as { start: number }).start,
				seconds: (keyframe.content as TSR.TimelineContentCCGTemplate).data?.seconds,
			}))
			.filter((keyframe) => keyframe.seconds !== undefined)
		expect(milestones).toEqual([
			{ seconds: 100, start: 200 },
			{ seconds: 200, start: 100300 },
			{ seconds: 300, start: 200300 },
		])

		const tickStarts = (corrected.content.timelineObjects ?? [])
			.filter((obj) => obj.layer === CasparCGLayers.CasparCGAudioTickPgm)
			.map((obj) => (obj.enable as { start: number }).start)
		expect(tickStarts).toEqual([200, 100300, 200300])
	})

	it('is idempotent and skips corrections inside the one-frame deadband', () => {
		const ctx = new PartContext(mockSegmentContext(), 'part-db-1')
		const reveal = createCountupRevealPiece(ctx, hybridCasparConfig, 'part-db-1')
		const predicted = retimeCountupRevealPieceForShowClock(reveal, hybridCasparConfig, 38770)

		const withinDeadband = retimeCountupRevealPieceForShowClock(predicted, hybridCasparConfig, 38740, {
			preserveScheduledThroughMs: 100,
			changeDeadbandMs: 40,
		})
		expect(withinDeadband).toBe(predicted)

		const exact = retimeCountupRevealPieceForShowClock(predicted, hybridCasparConfig, 38670, {
			preserveScheduledThroughMs: 100,
			changeDeadbandMs: 40,
		})
		expect(exact).not.toBe(predicted)
		const exactAgain = retimeCountupRevealPieceForShowClock(exact, hybridCasparConfig, 38670, {
			preserveScheduledThroughMs: 100,
			changeDeadbandMs: 40,
		})
		expect(exactAgain).toBe(exact)
	})

	it('keeps headline SFX volume defaults independent of the visual-only countup', () => {
		const vmixConfig = {
			...hybridCasparConfig,
			visionMixer: { type: VisionMixerDevice.VMix, host: '127.0.0.1', port: 8088, deviceId: 'vmix0' },
		}
		expect(getHeadlineSfxVolume(hybridCasparConfig)).toBe(1)
		expect(getHeadlineSfxVolume(vmixConfig)).toBe(0.5)
		expect(getHeadlineSfxVolume({ ...vmixConfig, audioLevels: { headlineSfxVolume: 0.8 } })).toBe(0.8)
	})
})

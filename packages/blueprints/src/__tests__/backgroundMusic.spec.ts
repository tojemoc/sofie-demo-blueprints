import { describe, expect, it } from 'vitest'

import { PieceLifespan, TSR } from '@sofie-automation/blueprints-integration'

import {
	BG_MUSIC_A_FILE,
	createBackgroundMusicStartPiece,
	createIntroBackgroundMusicMutePiece,
	createSportBackgroundMusicPiece,
	createWipeBackgroundMusicMutePiece,
	duckAudioBedPieceDuringWipe,
	isSportSegmentName,
	isZaverSegmentName,
	KOLISKA_BED_VOLUME,
	KOLISKA_HIT_DURATION_MS,
	KOLISKA_HIT_VOLUME,
} from '../base/showstyle/helpers/backgroundMusic.js'
import { CasparCGLayers } from '../base/studio/layers.js'
import { hybridCasparConfig } from './helpers/smokeRundownIngest.js'

const mockContext = {
	getHashId: (origin: string) => `hash_${origin}`,
	unhashId: (hash: string) => hash,
	logDebug: () => undefined,
	logInfo: () => undefined,
	logWarning: () => undefined,
	logError: () => undefined,
}

describe('isSportSegmentName', () => {
	it('matches Šport segment names', () => {
		expect(isSportSegmentName('Šport')).toBe(true)
		expect(isSportSegmentName('Sport NEXT')).toBe(true)
	})

	it('does not match unrelated names containing sport as a substring', () => {
		expect(isSportSegmentName('Transport')).toBe(false)
		expect(isSportSegmentName('Motorsport')).toBe(false)
	})
})

describe('koliska bed envelope', () => {
	it('starts loud then ducks after the hit window on LED and PGM', () => {
		const piece = createBackgroundMusicStartPiece(mockContext, hybridCasparConfig)
		expect(piece.lifespan).toBe(PieceLifespan.OutOnRundownEnd)
		const timelines = piece.content?.timelineObjects ?? []
		expect(timelines).toHaveLength(2)
		expect(timelines.map((tl) => tl.layer)).toEqual([
			CasparCGLayers.CasparCGAudioBed,
			CasparCGLayers.CasparCGAudioBedPgm,
		])

		for (const tl of timelines) {
			const content = tl.content as TSR.TimelineContentCCGMedia
			expect(content.mixer?.volume).toBe(KOLISKA_HIT_VOLUME)
			expect(tl.keyframes?.[0]?.enable).toEqual({ start: KOLISKA_HIT_DURATION_MS })
			expect((tl.keyframes?.[0]?.content as { mixer?: { volume?: number } }).mixer?.volume).toBe(
				KOLISKA_BED_VOLUME
			)
		}
	})

	it('does apply koliska keyframes to sport background music', () => {
		const piece = createSportBackgroundMusicPiece(mockContext, hybridCasparConfig, 'seg-sport')
		expect(piece.content, 'sport background music piece content missing').toBeDefined()
		const timelines = piece.content?.timelineObjects ?? []
		expect(timelines).toHaveLength(2)
		for (const timeline of timelines) {
			expect((timeline as { keyframes?: unknown[] }).keyframes?.[0]).toMatchObject({
				enable: { start: KOLISKA_HIT_DURATION_MS },
			})
		}
	})

	it('uses a 2s koliska hit window', () => {
		expect(KOLISKA_HIT_DURATION_MS).toBe(2000)
	})

	it('mutes LED+PGM beds for a themed wipe SFX window, then EMPTY→bed diff restarts it from 0', () => {
		const piece = createWipeBackgroundMusicMutePiece(hybridCasparConfig, 'part-sjv-1', 2500, 'wipes/wipe_sjv')
		expect(piece.name).toBe('BG music mute (Wipe)')
		const preroll = hybridCasparConfig.casparcgLatency
		// Piece duration includes preroll so Sofie does not truncate the Take-relative mute.
		expect(piece.enable).toEqual({ start: 0, duration: preroll + 2500 })
		expect(piece.lifespan).toBe(PieceLifespan.WithinPart)
		expect(piece.prerollDuration).toBe(preroll)
		// `wipe_sjv.mov` SFX starts ~40 ms in — the bed stays live under the silent head.
		const sfxOffsetMs = 40
		const timelines = piece.content?.timelineObjects ?? []
		expect(timelines.map((tl) => tl.layer)).toEqual([
			CasparCGLayers.CasparCGAudioBed,
			CasparCGLayers.CasparCGAudioBedPgm,
		])
		for (const tl of timelines) {
			// Take-relative: object start offsets piece preroll so mute covers the sting tail.
			expect(tl.enable).toEqual({ start: preroll + sfxOffsetMs, duration: 2500 - sfxOffsetMs })
			// EMPTY (not volume 0) — the media diff back to the bed file re-PLAYs it from 0.
			expect((tl.content as TSR.TimelineContentCCGMedia).file).toBe('EMPTY')
			expect(tl.priority).toBe(2)
		}
	})

	it('generic wipe mutes the bed file in place — no EMPTY, no seek-0 restart', () => {
		const piece = createWipeBackgroundMusicMutePiece(hybridCasparConfig, 'part-tema-1', 2500, 'wipes/wipe')
		const preroll = hybridCasparConfig.casparcgLatency
		expect(piece.enable).toEqual({ start: 0, duration: preroll + 2500 })
		const timelines = piece.content?.timelineObjects ?? []
		expect(timelines).toHaveLength(2)
		for (const tl of timelines) {
			expect(tl.enable).toEqual({ start: preroll + 400, duration: 2500 - 400 })
			// Same bed file at volume 0 — same-file diff keeps the loop position.
			const content = tl.content as TSR.TimelineContentCCGMedia
			expect(content.file).toBe(BG_MUSIC_A_FILE)
			expect(content.mixer?.volume).toBe(0)
		}
	})

	it('resets bed A coming out of the Intro overlay (EMPTY → re-PLAY from 0)', () => {
		const piece = createIntroBackgroundMusicMutePiece(hybridCasparConfig, 'intro', 3000)
		expect(piece.enable).toEqual({ start: 0, duration: 3000 })
		const timelines = piece.content?.timelineObjects ?? []
		expect(timelines).toHaveLength(2)
		for (const tl of timelines) {
			expect(tl.enable).toEqual({ start: 0, duration: 3000 })
			expect((tl.content as TSR.TimelineContentCCGMedia).file).toBe('EMPTY')
			expect(tl.priority).toBe(2)
		}
	})

	it('detects ZAVER+AVIZO segment names', () => {
		expect(isZaverSegmentName('ZÁVER + AVIZO')).toBe(true)
		expect(isZaverSegmentName('Zaver')).toBe(true)
		expect(isZaverSegmentName('POČASIE')).toBe(false)
		expect(isZaverSegmentName('Headlines')).toBe(false)
	})

	it('ducks sport C during wipe then restores the koliska bed volume at wipe CLEAR', () => {
		const piece = createSportBackgroundMusicPiece(mockContext, hybridCasparConfig, 'seg-sport')
		const wipeMs = 2500
		duckAudioBedPieceDuringWipe(piece, wipeMs, 0)
		for (const tl of piece.content?.timelineObjects ?? []) {
			const keyframes =
				(tl as { keyframes?: Array<{ enable?: { start?: number }; content?: unknown }> }).keyframes ?? []
			const muteKf = keyframes.find((kf) => kf.enable?.start === 0)
			const restoreKf = keyframes.find((kf) => kf.enable?.start === wipeMs)
			expect((muteKf?.content as { mixer?: { volume?: number } })?.mixer?.volume).toBe(0)
			// Koliska duck at 2s is before wipe end — restore must not jump back to hit volume.
			expect((restoreKf?.content as { mixer?: { volume?: number } })?.mixer?.volume).toBe(KOLISKA_BED_VOLUME)
			expect(keyframes.some((kf) => kf.enable?.start === KOLISKA_HIT_DURATION_MS)).toBe(false)
		}
	})
})

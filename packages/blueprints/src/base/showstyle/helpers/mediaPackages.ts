import { Accessor, ExpectedPackage, ICommonContext } from '@sofie-automation/blueprints-integration'

import { changeExtension, literal } from '../../../common/util.js'
import { StudioConfig } from '../../studio/helpers/config.js'

/** Resolved Package Manager folder paths used by applyConfig. */
export interface MediaPackagesConfig {
	casparcgMediaFolder: string
	ingestMediaFolder: string
	httpProxyBaseUrl: string
}

/** Package container id for the ingest/staging folder (source for copy workflow). */
export const INGEST_PACKAGE_CONTAINER_ID = 'ingest0'

/** Package container id for the CasparCG playout media folder (copy target). */
export const CASPARCG_PACKAGE_CONTAINER_ID = 'casparcg0'

/** Package container id for the HTTP proxy used by preview/thumbnail side effects. */
export const HTTP_PROXY_PACKAGE_CONTAINER_ID = 'httpProxy0'

/**
 * Media path convention on CasparCG / ingest root:
 *   clips/<file>.mp4                    — legacy flat clips
 *   loops/<file>                        — persistent loops
 *   wipes/<file>                        — persistent wipes
 *   assets/<file>                       — persistent assets
 *   <yy>_PROJEKTY/016_Spravy_360s/<MMDD>/<file> — daily NAS clips
 *
 * VT `fileName` and gfx/headline `iluFile` should use this layout so Package Manager
 * can *verify* files under the ingest / Caspar folders. Those LOCAL_FOLDER accessors
 * are read-only — PM must not copy or delete operator-placed NAS media.
 */
export const DEMO_MEDIA_PATH_PATTERN = /^(clips|loops|wipes|assets)\/[^/]+$/
export const DAILY_CLIP_PATH_PATTERN = /^\d{2}_PROJEKTY\/016_Spravy_360s\/\d{4}\/[^/]+$/

/** @deprecated Use DEMO_MEDIA_PATH_PATTERN — kept for older ingest payloads. */
export const SPRAVY_CLIPS_PATH_PATTERN = /^spravy\/[^/]+\/clips\/.+/

export function isDemoMediaPath(filePath: string): boolean {
	return DEMO_MEDIA_PATH_PATTERN.test(filePath) || DAILY_CLIP_PATH_PATTERN.test(filePath)
}

/** @deprecated Prefer isDemoMediaPath. */
export function isSpravyClipPath(filePath: string): boolean {
	return isDemoMediaPath(filePath) || SPRAVY_CLIPS_PATH_PATTERN.test(filePath)
}

/** Preserve valid daily NAS paths; flatten legacy/unknown clip paths to `clips/<basename>`. */
export function getDemoClipPath(_rundownExternalId: string | undefined, fileName: string): string {
	const normalized = fileName.replace(/\\/g, '/').replace(/^\/+/, '')
	if (DAILY_CLIP_PATH_PATTERN.test(normalized)) {
		return normalized
	}
	const basename = normalized.replace(/^.*[/\\]/, '')
	return `clips/${basename}`
}

/** @deprecated Prefer getDemoClipPath. */
export function getSpravyClipPath(rundownExternalId: string, fileName: string): string {
	return getDemoClipPath(rundownExternalId, fileName)
}

const MEDIA_FILE_EXTENSION = /\.(mp4|mov|mxf|mkv|webm|wav)$/i

/** Any basename extension (e.g. `.avi`), not limited to Caspar PLAY-strippable types. */
const ANY_FILENAME_EXTENSION = /\.[^./\\]+$/

/** Strip container extension for Caspar PLAY / MEDIA timeline (CLS paths omit extension). */
export function toCasparPlayPath(filePath: string): string {
	return filePath.replace(MEDIA_FILE_EXTENSION, '')
}

/**
 * Package Manager `LOCAL_FOLDER` looks up an exact relative path on disk.
 * Caspar PLAY paths for loops / wipes / assets often omit the extension
 * (`assets/intro_michal`) while the real file is `assets/intro_michal.mov`.
 * Without this mapping, Core reports "Titles/Lower Third can't be found on the
 * playout system" even though Caspar plays the clip successfully.
 *
 * Any path that already has a filename extension is left unchanged (including
 * non-Caspar types like `.avi`). Only extensionless `loops/` / `wipes/` /
 * `assets/` paths get `.mov` appended. Extensionless `clips/` paths are left
 * unchanged — callers must supply the real extension.
 */
export function toPackageManagerPath(filePath: string): string {
	if (ANY_FILENAME_EXTENSION.test(filePath)) {
		return filePath
	}
	if (/^(loops|wipes|assets)\//i.test(filePath)) {
		return `${filePath}.mov`
	}
	return filePath
}

export function normalizeLocalFolderPath(folderPath: string): string {
	// Sofie studio config is JSON — backslashes are treated as escapes in the UI and
	// often get mangled/dropped on save. Normalize to forward slashes (valid on Windows).
	return folderPath.trim().replace(/\\/g, '/')
}

type LegacyMediaPackages = {
	casparcgMediaFolder?: string
	ingestMediaFolder?: string
	httpProxyBaseUrl?: string
}

/**
 * Resolve Package Manager folder paths from studio config.
 * Prefers flat top-level fields (Sofie UI persists these reliably); falls back to the
 * legacy nested `mediaPackages` object if still present in an older studio config.
 */
export function getMediaPackagesConfig(config: StudioConfig): MediaPackagesConfig {
	const legacy = (config as StudioConfig & { mediaPackages?: LegacyMediaPackages }).mediaPackages

	const casparcgMediaFolder = normalizeLocalFolderPath(
		config.casparcgMediaFolder ?? legacy?.casparcgMediaFolder ?? 'c:/casparcg/sofie-demo-media'
	)
	const ingestMediaFolder = normalizeLocalFolderPath(
		config.ingestMediaFolder ?? legacy?.ingestMediaFolder ?? casparcgMediaFolder
	)

	return {
		casparcgMediaFolder,
		ingestMediaFolder,
		httpProxyBaseUrl: (
			config.httpProxyBaseUrl ??
			legacy?.httpProxyBaseUrl ??
			'http://localhost:8080/package'
		).trim(),
	}
}

export function createIngestMediaFileSource(filePath: string): ExpectedPackage.ExpectedPackageMediaFile['sources'] {
	return [
		{
			containerId: INGEST_PACKAGE_CONTAINER_ID,
			accessors: {
				// `type` must match the studio packageContainer accessor so Package Manager can
				// deep-merge (otherwise type stays undefined → getAccessorStaticHandle throws).
				ingest0: {
					type: Accessor.AccessType.LOCAL_FOLDER,
					filePath,
				},
			},
		},
	]
}

export function createMediaFileExpectedPackage(
	context: ICommonContext,
	filePath: string,
	layers: string[],
	options?: { includeSideEffects?: boolean }
): ExpectedPackage.ExpectedPackageMediaFile {
	const includeSideEffects = options?.includeSideEffects !== false
	const packagePath = toPackageManagerPath(filePath)

	return literal<ExpectedPackage.ExpectedPackageMediaFile>({
		_id: context.getHashId(packagePath, true),
		layers,
		type: ExpectedPackage.PackageType.MEDIA_FILE,
		content: {
			filePath: packagePath,
		},
		version: {},
		contentVersionHash: '',
		sources: createIngestMediaFileSource(packagePath),
		sideEffect: includeSideEffects
			? {
					previewContainerId: HTTP_PROXY_PACKAGE_CONTAINER_ID,
					thumbnailContainerId: HTTP_PROXY_PACKAGE_CONTAINER_ID,
					previewPackageSettings: {
						path: `previews/${changeExtension(packagePath, 'webm')}`,
					},
					thumbnailPackageSettings: {
						path: `thumbnails/${changeExtension(packagePath, 'jpg')}`,
						seekTime: 0,
					},
				}
			: {},
	})
}

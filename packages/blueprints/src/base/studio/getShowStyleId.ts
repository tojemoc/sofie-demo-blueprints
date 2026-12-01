import type { ReadonlyDeep } from 'type-fest'

import { IBlueprintShowStyleBase, IngestRundown, IStudioContext } from '@sofie-automation/blueprints-integration'

export function getShowStyleId(
	_context: IStudioContext,
	showStyles: ReadonlyDeep<IBlueprintShowStyleBase[]>,
	_ingestRundown: IngestRundown
): string | null {
	const showStyle = showStyles.find((s) => s.blueprintId === 'spravy360s')
	return showStyle?._id ?? null
}

import { onExampleDispose, runExample } from '../example';
import { MapEvent } from '@urban-toolkit/autk-map';
import { seedFlow, startDatabase, taxiMap, taxiStudy } from './taxi-flows';

void runExample(async () => {
    const db = await startDatabase();
    onExampleDispose(() => { void db.destroy(); });
    const map = await taxiMap();
    const study = await taxiStudy(map, db);
    onExampleDispose(study.dispose);
    seedFlow(map);
    map.events.on(MapEvent.NAMED_SELECTION, ({ selections }) => { void study.refresh(selections); });
    await study.refresh(map.namedSelections);
});

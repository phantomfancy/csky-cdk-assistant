import * as assert from 'assert';
import { workspaceQuickPickItems } from '../core/workspacePicker';

suite('CDK workspace picker', () => {
    test('distinguishes sibling folders without changing order or selection', () => {
        const workspaces = [
            { name: 'app', path: 'D:/work/app/app.cdkws', projects: [] },
            { name: 'boot', path: 'D:/work/boot/boot.cdkws', projects: [] },
            { name: 'app', path: 'D:/work/app-hwacc/app.cdkws', projects: [] },
        ];
        const picks = workspaceQuickPickItems(workspaces);

        assert.deepStrictEqual(picks.map(({ label, description }) => [label, description]), [
            ['app', 'app'],
            ['boot', ''],
            ['app', 'app-hwacc'],
        ]);
        picks.forEach((pick, index) => assert.strictEqual(pick.item, workspaces[index]));
    });

    test('keeps differences at multiple directory levels', () => {
        assert.deepStrictEqual(descriptions([
            'trunk/app/app.cdkws',
            'project/psm/app/app.cdkws',
            'project/psm/app/firmware/app.cdkws',
            'project/rotor/app/firmware/app.cdkws',
        ]), ['trunk', 'project/psm', 'project/psm/…/firmware', 'project/rotor']);
    });

    test('retains filenames for a shared directory or a different workspace name', () => {
        assert.deepStrictEqual(descriptions(['app.cdkws', 'board.cdkws']), [
            'app.cdkws', 'board.cdkws',
        ]);
        assert.deepStrictEqual(descriptions(['test/board.cdkws']), ['board.cdkws']);
    });

    test('distinguishes a parent folder from a nested copy', () => {
        assert.deepStrictEqual(descriptions(['app/app.cdkws', 'app/app/app.cdkws']), [
            'app.cdkws', 'app',
        ]);
    });
});

function descriptions(paths: string[]): string[] {
    const workspaces = paths.map((path) => ({ name: 'app', path, projects: [] }));
    return workspaceQuickPickItems(workspaces).map((pick) => pick.description);
}

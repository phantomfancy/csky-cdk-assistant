import * as assert from 'node:assert/strict';
import {
    parseCompilationCommands,
} from '../features/build/compilationDatabase';

suite('CDK compilation database', () => {
    test('keeps the compiler arguments and make working directory for each source', () => {
        const directory = 'C:/Firmware Projects/app';
        const log = [
            `make[1]: Entering directory '${directory}'`,
            String.raw`"C:/CDK Tools/bin/csky-elfabiv2-gcc.exe" -c "src/main file.c" -I"../common headers" -DNAME='"board A"' -include ../config.c -o Obj/main.o`,
            'csky-elfabiv2-g++ -c src/task.cpp -o Obj/task.o',
            'csky-elfabiv2-gcc -c crt0.S -o Obj/crt0.o',
            'csky-elfabiv2-gcc -o Obj/app.elf Obj/main.o Obj/task.o Obj/crt0.o',
            `make[1]: Leaving directory '${directory}'`,
        ].join('\r\n');

        const commands = parseCompilationCommands(log, 'C:/Firmware Projects');

        assert.deepEqual(commands.map(({ directory: cwd, file }) => [cwd, file]), [
            [directory, `${directory}/src/main file.c`],
            [directory, `${directory}/src/task.cpp`],
            [directory, `${directory}/crt0.S`],
        ]);
        assert.deepEqual(commands[0].arguments, [
            'C:/CDK Tools/bin/csky-elfabiv2-gcc.exe',
            '-c', 'src/main file.c', '-I../common headers', '-DNAME="board A"',
            '-include', '../config.c', '-o', 'Obj/main.o',
        ]);
    });

    test('rejects concurrent make directories that cannot be assigned to commands', () => {
        assert.throws(
            () => parseCompilationCommands([
                "make[1]: Entering directory 'C:/firmware/one'",
                "make[1]: Entering directory 'C:/firmware/two'",
            ].join('\n'), 'C:/firmware'),
            /无法从 CDK 重建输出确定编译工作目录/,
        );
    });
});

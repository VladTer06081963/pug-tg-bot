'use strict';

const fs = require('fs');

class Logger {
    constructor(logFile) {
        this.stream = fs.createWriteStream(logFile, { flags: 'a' });
    }

    info(msg)  { this._write('INFO',  msg); }
    warn(msg)  { this._write('WARN',  msg); }
    error(msg) { this._write('ERROR', msg); }

    _write(level, msg) {
        const line = `[${new Date().toISOString()}] [${level}] ${msg}`;
        this.stream.write(line + '\n');
        console.log(line);
    }
}

module.exports = { Logger };

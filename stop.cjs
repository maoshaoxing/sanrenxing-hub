'use strict';
const fs = require('fs');
const path = require('path');
const config = require('./lib/config.cjs');
const rtFile = path.join(config.dataDir, 'runtime.json');
try {
  const rt = JSON.parse(fs.readFileSync(rtFile, 'utf8'));
  if (rt && rt.pid) {
    try { process.kill(rt.pid); console.log('已停止协同台后台服务（PID ' + rt.pid + '）'); }
    catch (e) { console.log('后台服务可能已经停止'); }
  }
  try { fs.unlinkSync(rtFile); } catch {}
} catch {
  console.log('未找到正在运行的协同台后台服务');
}

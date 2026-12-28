function listWriteContenders(entries, ownEntry, pattern) {
  const alive = [];
  const dead = [];
  for (const entry of entries) {
    if (entry.name === ownEntry || !entry.isDirectory()) continue;
    const match = pattern.exec(entry.name);
    if (!match) continue;

    const owner = { name: entry.name, pid: Number(match[1]) };
    try {
      process.kill(owner.pid, 0);
    } catch (error) {
      if (error.code === 'ESRCH') {
        dead.push(owner);
        continue;
      }
      if (error.code !== 'EPERM') throw error;
    }
    alive.push(owner);
  }
  return { alive, dead };
}

module.exports = { listWriteContenders };

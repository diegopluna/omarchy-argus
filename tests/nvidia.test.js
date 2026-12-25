// No GPU required. Exercise the production sampler using synthetic sysfs
// and a stubbed CLI, including bash -s (the remote monitor transport).
const assert = require("node:assert/strict")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const {execFileSync} = require("node:child_process")
const M = require("../Model.js")
const a = "0000:01:00.0", b = "0000:02:00.0"
const idle = "0, 0, 0, P8, 0, GTX 1650, 0, 46, 1, 4096, 2.3"
const tick = (row, prior, now, policy="auto", status="active") =>
  M.parseSample("###NVPOWER\n" + [a,status,policy,row].join("|"), null, prior, now)
const one = tick(idle, {}, 1000)
assert.deepEqual(M.nvidiaQuietArgs(one.nvState, 2000), [])
const two = tick(idle, one.nvState, 3000)
assert.deepEqual(M.nvidiaQuietArgs(two.nvState, 5000), ["nvquiet=" + a])
const paused = tick("", two.nvState, 5000)
assert.ok(paused.gpus[0].paused && !paused.gpus[0].asleep)
assert.equal(M.metricValue("vram", {gpu: paused.gpus[0]}), "")
assert.ok(Number.isNaN(paused.gpus[0].powerW))
assert.deepEqual(M.nvidiaQuietArgs(paused.nvState, 38000), [])
assert.equal(tick(idle, paused.nvState, 38000).nvState[a].until, 98000)
const asleep = tick("", paused.nvState, 7000, "auto", "suspended")
assert.ok(asleep.gpus[0].asleep && asleep.nvidiaSuspended)
assert.deepEqual(M.nvidiaQuietArgs(asleep.nvState, 8000), [])
assert.equal(tick(idle, asleep.nvState, 9000).gpus[0].name, "GTX 1650")
for (const busy of [idle.replace("1650, 0", "1650, 95"), idle.replace("P8","P2"),
                    "1"+idle.slice(1), idle.replace("0, 0, 0,", "0, 5, 0,"), idle.replace("0, P8", "7, P8")])
  assert.equal(tick(busy, one.nvState, 3000).nvState[a].idle, 0)
assert.equal(tick(idle, two.nvState, 5000, "on").nvState[a].until, 0)
assert.ok(tick("", {}, 1000).nvState[a].until > 1000)
assert.deepEqual(M.nvidiaQuietArgs({"$(bad)": {until: 7000}}, 2000), [])
assert.deepEqual(M.pushHistory([0], null), [0,null])
let ring = M.pushHourHist(null, {gpu: null}, 1000)
ring = M.pushHourHist(ring, {gpu: null}, 62000)
assert.deepEqual(ring.gpu.values, [null])
assert.deepEqual(M.restoreHistory(M.serializeHistory(ring, ring, [], 62000),62000).hour.gpu.values,[null])

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "argus-nv-"))
try {
  const src = fs.readFileSync(path.join(__dirname,"../sample.sh"),"utf8")
  const code = src.slice(src.indexOf("mode="),src.indexOf("# Trim trailing")) +
    src.slice(src.indexOf("echo '###NVPOWER'"),src.indexOf("# Top processes are only"))
  fs.mkdirSync(tmp+"/proc/driver/nvidia/gpus",{recursive:true})
  fs.writeFileSync(tmp+"/proc/driver/nvidia/version","test")
  fs.writeFileSync(tmp+"/nvidia-smi",'#!/bin/bash\necho "$2" >> "$TEST_DIR/log"\necho "'+idle+'"\n',{mode:0o755})
  function device(id,status,policy) {
    fs.mkdirSync(tmp+"/proc/driver/nvidia/gpus/"+id,{recursive:true})
    const pm = tmp+"/sys/bus/pci/devices/"+id+"/power/"
    fs.mkdirSync(pm,{recursive:true})
    fs.writeFileSync(pm+"runtime_status",status)
    fs.writeFileSync(pm+"control",policy)
  }
  function sample(args, expected) {
    fs.writeFileSync(tmp+"/log","")
    const out=execFileSync("bash",["-s","--","dynamic",...args],{
      input:code.replaceAll("/proc/",'"$TEST_DIR"/proc/').replaceAll("/sys/",'"$TEST_DIR"/sys/'),
      env:{...process.env,TEST_DIR:tmp,PATH:tmp+":"+process.env.PATH},encoding:"utf8"})
    assert.equal(fs.readFileSync(tmp+"/log","utf8").trim(),expected)
    return out
  }
  device(a,"active","auto")
  device(b,"suspended","auto")
  sample([],a)
  sample(["nvquiet="+a],"")
  device(a,"suspending","auto")
  sample([],"")
  device(a,"","auto")
  sample([],"")
  device(b,"active","on")
  sample(["nvquiet="+b],b)
  device(a,"suspended","auto")
  const mixed=M.parseSample(sample([],b),null,one.nvState,3000)
  assert.equal(mixed.gpus.length,2)
  assert.ok(mixed.gpus[0].asleep && !mixed.gpus[1].asleep)
} finally { fs.rmSync(tmp,{recursive:true,force:true}) }
console.log("NVIDIA runtime PM tests passed")

'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
const controls = new Map();
const elements = new Map();
const storage = new Map();
const context2d = new Proxy({}, { get: () => () => {} });

function element() {
  const listeners = new Map();
  return {
    options: [],
    append(option) { this.options.push(option); },
    addEventListener(type, callback) { listeners.set(type, callback); },
    dispatch(type) { listeners.get(type)(); },
    getContext() { return context2d; },
    blur() {}
  };
}

function createGame() {
  controls.clear();
  elements.clear();
  const sandbox = vm.createContext({
    document: {
      getElementById(id) {
        if (!elements.has(id)) elements.set(id, element());
        return elements.get(id);
      },
      createElement: element,
      querySelectorAll: () => []
    },
    window: {
      addEventListener(type, callback) { controls.set(type, callback); },
      localStorage: {
        getItem: key => storage.get(key),
        setItem: (key, value) => storage.set(key, value)
      }
    },
    requestAnimationFrame() {}
  });
  vm.runInContext(script, sandbox);
  return expression => vm.runInContext(expression, sandbox);
}

const dt = 1 / 120;
const controlKeys = ['KeyW','KeyS','ArrowUp','ArrowDown','Space'];
function key(type, code) {
  controls.get(type)({code, target: {}, preventDefault() {}});
}
function input(throttle, pitch, photo, plane) {
  const requested = [
    plane.throttle < throttle - .007,
    plane.throttle > throttle + .007,
    plane.pitch < pitch - .017,
    plane.pitch > pitch + .017,
    photo
  ];
  for (const [index, code] of controlKeys.entries()) key(requested[index] ? 'keydown' : 'keyup', code);
}
function cruise(throttle, height, photo, plane) {
  const climb = Math.max(-29, Math.min(50, (height - plane.y) * .49));
  const lift = (climb - (plane.speed - 115) * .2 + 11) / (plane.speed * .82);
  const pitch = Math.asin(Math.max(-.45, Math.min(.45, lift)));
  input(throttle, pitch, photo, plane);
}

const routes = [
  {cruise:135},
  {cruise:105},
  {cruise:114, outbound:[[2900,160]], inbound:[[3200,163]]},
  {cruise:115, fast:true},
  {cruise:130},
  {cruise:119, outbound:[[2650,139]], inbound:[[2550,136]], short:true},
  {cruise:113, fast:true},
  {cruise:115, fast:true},
  {cruise:108, outbound:[[3020,197]], inbound:[[3640,194]]},
  {cruise:105, fast:true, short:true},
  {cruise:110, outbound:[[3000,207],[3840,108],[4270,210]], inbound:[[5800,208]], short:true}
];

function select(index) {
  const menu = elements.get('sortie');
  menu.value = String(index);
  menu.dispatch('change');
}
function landing(plane, route) {
  if (route.short) {
    if (plane.x > 1420) return [.44, 74];
    if (plane.x > 1070) return [.34, 39];
    if (plane.x > 870) return [.27, 24];
    return [.24,-38];
  }
  if (plane.x > 1550) return [.47,100];
  if (plane.x > 1120) return [.34,52];
  return [.24,-38];
}
function fly(run, index, options={}) {
  select(index);
  key('keydown','Enter');
  assert.equal(run('mode'), 'flight');
  const route = routes[index];
  let turnSent = false;
  let observedCloud = false;
  let peakAlert = 0;
  const timeline=[];
  for (let tick=0; tick<18000 && run('mode==="flight"'); tick++) {
    const p=run('plane');
    if (tick%600===0) timeline.push([Math.round(p.x),Math.round(p.y),Math.round(p.speed),p.sight.toFixed(2)]);
    if (p.cover) observedCloud = true;
    peakAlert = Math.max(peakAlert,p.sight);
    if (!p.departed) input(1,.48,false,p);
    else if (p.grounded) input(0,0,false,p);
    else if (!p.photo&&!(options.oneFrame&&p.frames.some(frame=>frame.captured))) {
      const height=options.unsafe?route.cruise:route.outbound?.find(([x])=>p.x<x)?.[1]??route.cruise;
      const throttle=p.x<2950?.7:(route.fast?.88:.59);
      cruise(throttle,height,options.photo!==false,p);
    } else if (p.dir===1&&!turnSent) {
      key('keydown','KeyX');
      key('keyup','KeyX');
      turnSent=true;
    } else if (p.x>2300) {
      const height=route.inbound?.find(([x])=>p.x<x)?.[1]??route.cruise;
      cruise(.68,height,false,p);
    } else {
      const [throttle,height]=landing(p,route);
      cruise(throttle,height,false,p);
    }
    run('step('+dt+')');
    if (options.oneFrame&&p.departed&&p.grounded&&p.speed<6) break;
  }
  const final=run('plane');
  return {result:run('mode'),title:elements.get('title').textContent,observedCloud,peakAlert,final,timeline};
}

let run=createGame();
assert.equal(elements.get('sortie').options.length,routes.length);
assert.equal(elements.get('progress').textContent,'0 / '+routes.length+' complete');

for (let index=0; index<routes.length; index++) {
  const flight=fly(run,index);
  const summary=[index+1,flight.title,flight.final.seconds.toFixed(1)+'s','alert '+flight.peakAlert.toFixed(2),flight.observedCloud?'used cover':'clear air'];
  if (flight.result!=='win') console.error(summary.join(' | '),flight.timeline,flight.final);
  assert.equal(flight.result,'win','Sortie '+(index+1)+' must be completable with flight inputs');
  assert.ok(flight.final.frames.every(frame=>frame.captured));
  assert.ok(flight.final.grounded&&flight.final.speed<6);
  assert.equal(elements.get('progress').textContent,(index+1)+' / '+routes.length+' complete');
  run('draw()');
  if (index+1<routes.length) {
    elements.get('action').dispatch('click');
    assert.equal(run('mode'),'brief');
    assert.equal(elements.get('sortie').value,String(index+1));
  }
  console.log(summary.join(' | '));
}

run=createGame();
assert.equal(elements.get('progress').textContent,routes.length+' / '+routes.length+' complete');
select(0);
key('keydown','Enter');
key('keydown','KeyP');
assert.equal(run('mode'),'pause');
assert.equal(elements.get('sortie').disabled,true);
key('keydown','KeyP');
assert.equal(run('mode'),'flight');
for (let tick=0; tick<2000&&run('mode==="flight"'); tick++) {
  input(1,0,false,run('plane'));
  run('step('+dt+')');
}
assert.equal(elements.get('title').textContent,'OVERRUN');
const missed=fly(run,0,{photo:false});
assert.equal(missed.title,'SPOTTED');
const mastStrike=fly(run,8,{unsafe:true});
assert.equal(mastStrike.title,'MAST STRIKE');
const partialFilm=fly(run,6,{oneFrame:true});
assert.equal(partialFilm.result,'flight','Landing with one image of two should keep the sortie active');
assert.equal(partialFilm.final.frames.filter(frame=>frame.captured).length,1);
assert.ok(partialFilm.final.grounded&&partialFilm.final.speed<6);
key('keydown','KeyP');
assert.equal(run('mode'),'pause');
run=createGame();
select(7);
const bankMovement=run('cloudX(sortie.clouds[0],0)-cloudX(sortie.clouds[0],2)');
assert.ok(Math.abs(bankMovement)>10,'Fog Channel banks should move visibly in flight');
run('draw()');
console.log('Campaign advancement, storage reload, pause, overrun, lookout, mast strike, partial film, and cloud movement checked.');


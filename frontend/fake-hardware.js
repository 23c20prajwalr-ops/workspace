"use strict";

const args = process.argv.slice(2);
const urlIdx = args.indexOf("--url");
const BASE = urlIdx >= 0 ? args.splice(urlIdx , 2 )[1] : "https://localhost:3000";
const ids = args.length ? args : ["m1" , "m2" , "m3" , "m4"];

const range = {
    humidity : [30, 70],
    temp : [18 , 45],
    pressure : [990 , 1030],
    length : [20, 180],
};

function reading(mi , t) {
    const out = { machine : ids[mi]};
    Object.entries(range).forEach(([k,[lo , hi]] , ki) => {
        const mid = (lo + hi) / 2 , half = (hi - lo) /2;
        const amp = ids[mi]=== "m3" ? 1.05 : 0.55;
        const v = mid + half * amp * (0.75 * Math.sin(t / (14 + ki * 3) + mi * 1.7) + 0.25 * Math.sin(t / 4 + mi))
            + (Math.random() - 0.5) * half * 0.05;
    out[k] = +v.toFixed(2);
  });
  return out;
}

let t = 0;
async function tick() {
    t += 2;
    for(let i = 0 ; i < ids.length ; i++){
        try {
            const r = await fetch(BASE + "/api/ingest" , {
                method : "POST",
                headers : { "Content-Type" : "application/json"},
                body : JSON.stringify(reading(i , t)),
        
            });
            if (!r.ok) console.log(ids[i] , "->" , r.status , await r.text());
        }
        catch (e) {
            console.log("Cannot reach" , BASE , "- is server.js running?");
            return;
        }
    }
    console.log(new Date().toLocaleTimeString() , "sent" , ids.join(", "));
    }

    console.log("Fake hardware sending to" , BASE , "every 2 seconds. Ctrl + C to stop");
    tick();
    setInterval(tick, 2000);

/* Gateway Security · camera unit funnel preview. Nothing here sends data anywhere: answers stay in this browser tab.
   Words in [brackets] wait on the dealer agreement and leadership: change them in CFG below and every page updates. */
(function(){
"use strict";
var CFG={
  brand:"[Brand]",            /* the camera maker's name, if the dealer agreement allows it in ads */
  setup:"[48 hours]",          /* how fast a unit is live on site */
  guard:"[about $12,000]",     /* one guard, 12 hours every night, per month: 12 x 30 x $34 planning rate */
  promise:"[If the unit is ever down more than 24 hours, you don't pay for those days.] If your job moves, we move the unit. When you're done, we pick it up."
};
var SEG={
  site:{label:"Job sites",what:"Job site",
    line:"If your St. Louis job site sits empty every night and weekend, we'll have a camera unit watching it within "+CFG.setup+". No power or Wi-Fi needed.",
    head:"Your job site, watched every night. Live in "+CFG.setup+".",
    open:"This is what watches your job site when the crew goes home.",
    hook:"Your job site sits empty from Christmas to New Year's. Who's watching it?",
    g1:"Job Site Camera Trailers St. Louis",q:"construction site security camera rental st louis",aud:"builders and contractors in St. Louis"},
  dealer:{label:"Car and equipment lots",what:"Car or equipment lot",
    line:"If you run a car or equipment lot in St. Louis, this unit watches every row after close, talks to anyone who shouldn't be there, and calls us.",
    head:"Your lot, watched after close. Live in "+CFG.setup+".",
    open:"This is what watches your lot after you close.",
    hook:"Car dealers: someone's checking your door handles at 2 a.m.",
    g1:"Dealer Lot Security Cameras St. Louis",q:"car lot security camera st louis",aud:"dealership and yard managers in St. Louis"},
  lot:{label:"Parking lots and properties",what:"Parking lot or property",
    line:"If you manage a St. Louis property with one lot that's always the problem, a camera unit there costs less than a third of a guard every night.",
    head:"If you manage a parking lot in St. Louis: the whole lot, watched every night.",
    sub:"A mobile AI camera unit that watches every row, with no wiring and no construction.",open:"This is what watches your whole parking lot at night.",
    hook:"Property managers: got one lot that's always the problem?",
    g1:"Parking Lot Camera Units St. Louis",q:"parking lot security camera trailer st louis",aud:"property managers in St. Louis"},
  event:{label:"Events",what:"Event",
    line:"Running an event in St. Louis? We'll put a camera unit at your gate and one in your parking, for the weekend or the season.",
    head:"Camera units for your St. Louis event: the grounds, the gate and the parking.",
    sub:"Delivered, set up and picked up. One price covers up to a month.",open:"This is what watches your event, from the gate to the parking.",term:"One-month minimum",
    hook:"Running an event in St. Louis this spring? Here's the parking lot plan.",
    g1:"Event Security Camera Rental St. Louis",q:"event security camera rental st louis",aud:"event organizers in St. Louis"},
  combo:{label:"Guards plus cameras",what:"Parking lot or property",
    line:"For St. Louis property managers: officers on site and a mobile AI camera unit on watch, from one local company. One contact, one report, one bill.",
    head:"Officers on site and a camera unit on watch, from one St. Louis company.",
    sub:"Add a camera unit to any post. One contact, one report, one bill.",open:"This is the camera unit that works alongside your officers.",
    hook:"Property managers: your officer can't be in the lot and the lobby at once.",
    g1:"Guards and Camera Units St. Louis",q:"security guards and cameras st louis",aud:"property managers in St. Louis"}
};
/* The baton pass: every ad links to start/?s=<ad group>&c=<channel>. The page repeats the ad's promise in its headline,
   the line under it and the video's opening line, and the first text names what they asked about.
   When the lead form is connected, send the same two values as ad_group and ad_channel. */
var DEFAULT_HEAD="A camera unit on your lot in "+CFG.setup+". No power. No Wi-\u2060Fi. No guard bill.";
var WHATS=["Job site","Car or equipment lot","Parking lot or property","Event","Something else"];
var WHEN=["This week","In the next month","For an event on a set date","Just pricing for now"];
var HOWLONG=["A weekend or one event","1 to 3 months","3 to 12 months","Ongoing"];
var WATCH=[
 {opt:"Just send me the alerts",short:"alerts to you",reply:"You said you'd watch the alerts yourself. The unit sends them to your phone the moment it sees someone, with the clip."},
 {opt:"Your monitoring team watches it",short:"our team watching",reply:"You'd like our team watching it. When the unit sees someone after hours, a person checks the clip and talks to them through the speaker."},
 {opt:"A Gateway officer can respond",short:"an officer responding",reply:"You'd like an officer to respond. That's the part a camera-only company can't do: when the unit sees something, we can send a person, not just an email."},
 {opt:"Not sure yet",short:"not sure yet",reply:"You're not sure who should watch it yet. We'll go over the three options on the call. Most people start with our team watching it."}
];
var REPLY={
 "Job site":"Job sites are the busiest nights for theft: tools, copper, equipment, and holidays when nobody is around.",
 "Car or equipment lot":"Lots get hit after close: catalytic converters, tires, door handles checked row by row.",
 "Parking lot or property":"Most properties have one lot that causes most of the calls. That's where a unit pays for itself.",
 "Event":"For events we put one unit at the gate and one in the parking, and pick both up after.",
 "Something else":"Tell us more on the call and we'll say straight away if a unit fits."
};
var VIDEO=["No power. No Wi-Fi. We bring it, set it up and watch it for you.","Someone walks on at 2 a.m. The lights flash. A voice says: you're on camera, leave now.","Our team gets the alert, and you get the clip.","We're a St. Louis guard company. When it needs a person, we can send one.","Tell us where it would go. You'll have a price on one short call."];

var qs=new URLSearchParams(location.search);
function bag(){try{var o=JSON.parse(window.name||"{}");return o&&o.gw?o:{gw:1}}catch(e){return{gw:1}}}
function store(k,v){if(v===undefined){try{var r=sessionStorage.getItem(k);if(r!==null)return JSON.parse(r)}catch(e){}var b=bag();return b[k]===undefined?null:b[k]}
  try{sessionStorage.setItem(k,JSON.stringify(v))}catch(e){}try{var o=bag();o[k]=v;window.name=JSON.stringify(o)}catch(e2){}}
var segKey=SEG[qs.get("s")]?qs.get("s"):((store("gc-seg"))||null);
if(SEG[qs.get("s")])store("gc-seg",qs.get("s"));
var $=function(id){return document.getElementById(id)};
function el(tag,attrs,kids){var e=document.createElement(tag);if(attrs)for(var k in attrs){if(k==="text")e.textContent=attrs[k];else if(k==="on")for(var ev in attrs.on)e.addEventListener(ev,attrs.on[ev]);else e.setAttribute(k,attrs[k]);}(kids||[]).forEach(function(c){if(c)e.appendChild(typeof c==="string"?document.createTextNode(c):c)});return e}
function sample(){var s=SEG[segKey||"site"];return{name:"Sam",what:s.what,where:"Chesterfield, near Hwy 40 and Long Rd",when:"In the next month",howlong:"3 to 12 months",watch:2,email:"sam@sample-builder.example",company:"Sample Builders",phone:"314-555-0177",sample:true}}
function answers(){return store("gc-answers")||sample()}
function slots(){var out=[],d=new Date(),days=["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"],mon=["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"],times=["11:00 am","3:00 pm","9:30 am"],x=new Date(d.getTime());for(var i=0;i<3;i++){if(i!==1){x.setDate(x.getDate()+1);while(x.getDay()===0||x.getDay()===6)x.setDate(x.getDate()+1)}out.push(days[x.getDay()]+", "+mon[x.getMonth()]+" "+x.getDate()+" at "+times[i])}return out}
document.querySelectorAll("[data-cfg]").forEach(function(n){n.textContent=CFG[n.getAttribute("data-cfg")]});
var page=document.body.getAttribute("data-page");

/* ---------- hub: the ads ---------- */
var HOOKS=[
 {a:"Holiday",t:"Your job site sits empty from Christmas to New Year's. Who's watching it?",s:"site"},
 {a:"Price",t:"A guard every night costs "+CFG.guard+" a month. This covers the same hours for less than a third of that.",s:"lot"},
 {a:"Speed",t:"No power. No Wi-Fi. Live on your lot in "+CFG.setup+".",s:"site"},
 {a:"Timing",t:"If you find out about theft in the morning, you found out too late.",s:"dealer"},
 {a:"Pattern break",t:"This camera talks back.",s:"lot"},
 {a:"Dealers",t:"Car dealers: someone's checking your door handles at 2 a.m.",s:"dealer"},
 {a:"Property managers",t:"Property managers: got one lot that's always the problem?",s:"lot"},
 {a:"Events",t:"Running an event in St. Louis this spring? Here's the parking lot plan.",s:"event"},
 {a:"Why us",t:"We're a guard company. Here's why we started renting cameras.",s:"lot"},
 {a:"Old cameras",t:"Most cameras record the theft. This one tries to stop it.",s:"dealer"},
 {a:"Copper",t:"Copper doesn't walk off in daylight. Here's who's watching at night.",s:"site"},
 {a:"Insurance",t:"One stolen skid steer costs more than a year of this.",s:"site"},
 {a:"Guards plus cameras",t:"Property managers: your officer can't be in the lot and the lobby at once.",s:"combo"}
];
if(page==="hub"){
  var cur=SEG[segKey]?segKey:"site";
  var draw=function(){
    var tabs=$("tabs");tabs.textContent="";
    Object.keys(SEG).forEach(function(k){tabs.appendChild(el("button",{type:"button","class":"tab","aria-pressed":String(k===cur),text:SEG[k].label,on:{click:function(){cur=k;draw()}}}))});
    var s=SEG[cur],ads=$("ads");ads.textContent="";
    var href=function(c){return "start/?s="+cur+"&c="+c};
    var who=function(sub){return el("div",{"class":"who"},[el("div",{"class":"logo",text:"G"}),el("div",null,[el("strong",{text:"Gateway Security"}),el("small",{text:sub})])])};
    var bar=function(cta){return el("div",{"class":"bar"},[el("span",{text:"Gateway Security · St. Louis"}),el("span",{"class":"go",text:cta||"Learn more"})])};
    ads.appendChild(el("div",{"class":"adwrap fade"},[el("h2",{text:"Facebook feed"}),el("a",{"class":"ad",href:href("meta")},[who("Sponsored"),el("div",{"class":"post",text:"80 seconds on what the unit does at 2 a.m. No setup fee on a 3-month agreement. Live in "+CFG.setup+"."}),el("div",{"class":"blackcard",text:s.line}),bar("Get quote")])]));
    ads.appendChild(el("div",{"class":"adwrap fade"},[el("h2",{text:"Instagram Reels"}),el("a",{"class":"ad reel",href:href("meta")},[el("div",{"class":"reelcard"},[el("div",{"class":"reeltop"},[el("span",{"class":"logo sm",text:"G"}),el("b",{text:"Gateway Security"}),el("small",{text:"Sponsored"})]),el("div",{"class":"reelhook",text:s.hook}),el("div",{"class":"reelcap",text:"Unit on camera at dusk · 1:20 · captions on"}),el("div",{"class":"reelcta",text:"Get quote  ›"})])])]));
    ads.appendChild(el("div",{"class":"adwrap fade"},[el("h2",{text:"Google Search"}),el("a",{"class":"ad search",href:href("google")},[el("div",{"class":"query",text:s.q}),el("div",{"class":"sm",text:"Sponsored · Gateway Security"}),el("div",{"class":"t",text:s.g1+" | Live in "+CFG.setup.replace(/[\[\]]/g,"")+" | No Setup Fee"}),el("div",{"class":"d",text:"Solar camera units with lights, speaker and AI alerts. A St. Louis guard company, so an officer can respond. Get a price on one short call."}),el("div",{"class":"sitelinks"},[el("span",{text:"What it does at night"}),el("span",{text:"Price vs a night guard"}),el("span",{text:"Events"}),el("span",{text:"Get a quote"})])])]));
    ads.appendChild(el("div",{"class":"adwrap fade"},[el("h2",{text:"Facebook · retargeting"}),el("a",{"class":"ad",href:href("meta")},[who("Sponsored · people who watched half the video"),el("div",{"class":"post",text:"Still thinking about it? Tell us where it would go, and you'll have a price on one short call. "+CFG.promise}),bar("Get quote")])]));
  };
  draw();
  var hb=$("hooks");if(hb){HOOKS.forEach(function(h,i){hb.appendChild(el("a",{"class":"hook",href:"start/?s="+h.s+"&c=meta"},[el("span",{"class":"hn",text:"Ad "+(i+1)+" · "+h.a}),el("span",{"class":"ht",text:h.t})]))})}
}

/* ---------- landing page and form ---------- */
if(page==="start"){
  var s=SEG[segKey];
  $("headline").textContent=s?s.head:DEFAULT_HEAD;
  if(s&&s.sub&&$("sub"))$("sub").insertBefore(document.createTextNode(s.sub+" "),$("sub").firstChild);
  if(s&&s.term&&$("term"))$("term").textContent=s.term;
  if(s&&s.open){VIDEO=[s.open].concat(VIDEO);$("cap").textContent=s.open}
  var cap=$("cap"),play=$("play"),vt;
  play.addEventListener("click",function(){var i=0;play.hidden=true;cap.textContent="“"+VIDEO[0]+"”";clearInterval(vt);vt=setInterval(function(){i++;if(i>=VIDEO.length){clearInterval(vt);cap.textContent="The camera video runs about 80 seconds.";play.hidden=false;return}cap.textContent="“"+VIDEO[i]+"”"},3400)});
  var a=store("gc-answers")||{};if(a.sample)a={};if(s&&!a.what)a.what=s.what;
  var step=0;
  function radios(name,legend,list,get,set){var fs=el("fieldset",null,[el("legend",{text:legend})]);list.forEach(function(o,n){var r=el("input",{type:"radio",name:name,id:name+n});r.checked=get()===(typeof o==="string"?o:n);var lab=el("label",{"class":"opt"+(r.checked?" sel":""),"for":name+n},[r,typeof o==="string"?o:o.opt]);r.addEventListener("change",function(){set(typeof o==="string"?o:n);var all=fs.querySelectorAll(".opt");for(var q=0;q<all.length;q++)all[q].className="opt";lab.className="opt sel"});fs.appendChild(lab)});return fs}
  var AC={name:"given-name",email:"email",company:"organization",phone:"tel",where:"street-address"};
  function text(id,type,lab,key,ph,main){var i=el("input",{type:type,id:id,name:key,value:a[key]||"",placeholder:ph||"",autocomplete:AC[key]||"off"});if(type==="email"){i.setAttribute("inputmode","email");i.setAttribute("autocapitalize","none")}i.addEventListener("input",function(){a[key]=i.value});return [el("label",{"for":id,"class":main?"main":"sm",text:lab}),i]}
  var Q=[
    function(){return{c:[radios("what","What do you want watched?",WHATS,function(){return a.what},function(v){a.what=v})],note:s?"We filled this in from the ad you came from. Change it if it's wrong.":"Pick the closest.",ok:function(){return a.what}}},
    function(){return{c:text("f-where","text","Where is it?","where","Address, or the nearest cross streets",true),note:"So we can check the spot and the drive.",ok:function(){return (a.where||"").trim()}}},
    function(){return{c:[radios("when","When do you need it?",WHEN,function(){return a.when},function(v){a.when=v}),radios("howlong","For how long?",HOWLONG,function(){return a.howlong},function(v){a.howlong=v})],ok:function(){return a.when&&a.howlong},bad:"Pick one of each."}},
    function(){return{c:[radios("watch","When the camera sees someone, who should act on it?",WATCH,function(){return a.watch},function(v){a.watch=v})],note:"This only changes the price. Every unit has lights, a speaker and alerts.",ok:function(){return a.watch!=null}}},
    function(){return{c:text("f-name","text","That's all we need to price it. Your first name?","name","",true),ok:function(){return (a.name||"").trim()}}},
    function(){return{c:text("f-email","email","Where should we send the price? Email first.","email","",true),ok:function(){return /.+@.+\..+/.test((a.email||"").trim())},bad:"Add an email we can send the price to."}},
    function(){return{c:text("f-co","text","Company name?","company","",true),ok:function(){return (a.company||"").trim()}}},
    function(){return{c:text("f-ph","tel","And the best phone number?","phone","",true).concat([el("p",{"class":"consent",text:"By sending this, you agree that Gateway Security may call and text you at this number about your request. Message and data rates may apply. Reply STOP to opt out."})]),ok:function(){return (a.phone||"").replace(/\D/g,"").length>=10},bad:"Add a 10-digit phone number so we can call you."}}
  ];
  function fit(){var b=$("book");if(!b)return;b.style.position="";var wide=window.matchMedia&&window.matchMedia("(min-width:901px)").matches;if(wide&&b.offsetHeight>window.innerHeight-48)b.style.position="static"}
  window.addEventListener("resize",fit);
  function drawForm(focus){
    var box=$("form");box.textContent="";var cur=Q[step](),last=step===Q.length-1;
    var warn=el("p",{"class":"warn",role:"status"});
    var f=el("form",{"class":"card fade",novalidate:""},[el("div",{"class":"count",text:"Step "+(step+1)+" of "+Q.length}),el("div",{"class":"prog"},[el("i",{style:"width:"+Math.round((step+1)/Q.length*100)+"%"})]),el("div",{"class":"q"},cur.c),cur.note?el("p",{"class":"sm",text:cur.note}):null,warn,el("div",{"class":"row"},[step>0?el("button",{type:"button","class":"btn line",text:"Back",on:{click:function(){step--;drawForm(true)}}}):el("span"),el("button",{type:"submit","class":"btn gold",text:last?"Get my price":"Next"})])]);
    f.addEventListener("submit",function(e){e.preventDefault();if(!cur.ok()){warn.textContent=cur.bad||"Answer this one to continue.";return}if(last){store("gc-answers",a);store("gc-booked",null);location.href="../thanks/"}else{step++;drawForm(true)}});
    box.appendChild(f);fit();if(focus){var first=f.querySelector("input");if(first&&first.type!=="radio")first.focus({preventScroll:true});$("book").scrollIntoView({block:"nearest"})}
  }
  if($("form"))drawForm(false);
  $("open").addEventListener("click",function(e){e.preventDefault();clearInterval(vt);$("book").scrollIntoView({behavior:"smooth",block:"start"})});
}

/* ---------- thank-you ---------- */
if(page==="thanks"){
  var t=answers(),w=WATCH[t.watch]||WATCH[3];
  $("hello").textContent="Thanks, "+t.name+". We're calling you with your price.";
  $("reply").textContent=(REPLY[t.what]||REPLY["Something else"])+" "+w.reply+" We'll call in the next few minutes to check the spot, and you'll have your price on that call.";
  var drawSlots=function(){var b=store("gc-booked"),box=$("slots");box.textContent="";slots().forEach(function(x){box.appendChild(el("button",{type:"button","class":"slot","aria-pressed":String(b===x),text:x,on:{click:function(){store("gc-booked",x);drawSlots()}}}))});
    $("slotlabel").textContent=b?"You're booked: "+b:"Rather we call at a set time? Pick one:";
    $("booked").hidden=!b;if(b)$("booked").textContent="Booked. 10 minutes, and we'll have your spot on the map.";};
  drawSlots();
  if(t.sample)$("samplenote").hidden=false;
}

/* ---------- every message the buyer gets ---------- */
if(page==="messages"){
  var m=answers(),mw=WATCH[m.watch]||WATCH[3];
  var L=function(t){return el("span",{"class":"lnk",text:t})};
  var steps=[
   {when:"Under a minute after the form",kind:"Text",body:["Hi "+m.name+", Gateway Security here. You asked about a camera unit for the "+m.what.toLowerCase()+" at "+m.where+". We'll call in a few minutes with your price. Here's what the unit does at night (80 seconds): ",L("Watch")]},
   {when:"Within 5 minutes",kind:"Call",body:["Sales calls: what happened, where it goes, how long, "+mw.short+", and the price on the same call. No answer: a second call right away."]},
   {when:"2 hours later, if we haven't talked",kind:"Email",subj:"Your camera unit price",body:["Hi "+m.name+",\n\nI can price your camera unit in about 10 minutes. I just need to know the site and what has been happening there. What time works for a quick call?\n\nGateway Security sales"]},
   {when:"The next 2 days, if we haven't talked",kind:"Call",body:["Sales tries again, morning and late afternoon."]},
   {when:"Day 5, if we haven't talked",kind:"Text",body:["Hi "+m.name+", it's the sales team at Gateway Security. Are you still dealing with the problem at your site? I can have a price to you on one short call."]},
   {when:"Right after you say yes",kind:"Email",subj:"Your camera unit agreement",body:["Hi "+m.name+",\n\nHere are the agreement and first invoice for the "+m.what.toLowerCase()+" at "+m.where+". Once both are done, the unit is on your site in "+CFG.setup+".\n\n"+CFG.promise+"\n\nGateway Security sales"]},
   {when:"4 days after the price, if you're still deciding",kind:"Text",body:["Hi "+m.name+", it's the sales team at Gateway Security. Is it the price, the timing, or something else holding up the camera unit? One word is fine."]},
   {when:"10 days after the price, if you're still deciding",kind:"Email",subj:"Should I close your camera quote?",body:["Hi "+m.name+",\n\nI will close your camera quote at the end of this week unless you would like to go ahead. If the timing changed, reply with a better month and I will call you then.\n\nGateway Security sales"]},
   {when:"The morning after the first night",kind:"Call",body:["Sales calls: how was the first night, and does the unit cover the spot you care about most?"]},
   {when:"One week in",kind:"Call",body:["Sales sends a clip or a \"quiet week\" note, and asks what else on the site worries you."]},
   {when:"Every month",kind:"Email",subj:"Your camera report",body:["One page: alerts seen, warnings given, visits made, and one clip."]},
   {when:"3 weeks before the term ends",kind:"Call",body:["Keep it, move it to your next site, or have us pick it up? Sales calls so it is never a surprise."]}
  ];
  var th=$("thread");
  steps.forEach(function(x){var cls=x.kind==="Email"?"kind email":x.kind==="Call"?"kind vm":"kind";var body=el("div",{"class":x.kind==="Email"?"mail":"bubble"},(x.subj?[el("b",{"class":"subj",text:x.subj})]:[]).concat(x.body));th.appendChild(el("div",{"class":"step"},[el("div",{"class":"when"},[el("span",{"class":cls,text:x.kind}),x.when]),body]))});
  $("who").textContent=m.sample?"Shown with sample answers. Fill in the form to see them with your own.":"Written from the answers "+m.name+" just gave.";
}
})();

/* Gateway Security · customer funnel preview. Nothing here sends data anywhere: answers stay in this browser tab. */
(function(){
"use strict";
var SEG={
  pm:{label:"All property managers",prop:"",
    line:"If you manage security for a St. Louis property and you're the one managing your security company, we want to walk your site with you and put the plan in writing.",
    head:"If you manage security for a St. Louis property, start here.",
    hook:"Already have a security company? Here's what a second opinion looks like.",g1:"St. Louis Security Officers",q:"security guard company st louis",aud:"property managers in St. Louis",sample:{sites:"3 sites, overnight 10pm to 6am",pain:1}},
  office:{label:"Office and commercial",prop:"Office",
    line:"If you manage a commercial building in St. Louis and you're still chasing your security company for reports, we want to walk your site with you and put the plan in writing.",
    head:"If you manage a commercial building in St. Louis, start here.",
    sub:"Officers for office, industrial and multi-tenant buildings, and a report you can see every morning.",open:"You manage a commercial building. Here's how we'd run your posts.",ack:"You asked about security for your commercial building.",
    hook:"Still chasing your security company for reports?",g1:"Security for St. Louis Commercial Buildings",q:"commercial security guard company st louis",aud:"property and facility managers in St. Louis",sample:{sites:"2 buildings, lobby desk 7am to 7pm weekdays",pain:2}},
  industrial:{label:"Industrial and warehouse",prop:"Industrial or warehouse",
    line:"If you run a warehouse, plant or yard in St. Louis and your gatehouse depends on whoever shows up tonight, we want to walk your site with you and put the plan in writing.",
    head:"If you run a warehouse, plant or yard in St. Louis, start here.",
    sub:"Gatehouse officers who check every vehicle and visitor in and out, and log every entry.",open:"You asked about your gate. Here's how we staff a gatehouse.",ack:"You asked about officers for your gate.",
    hook:"Running a gatehouse? Here's what a good one looks like.",g1:"Gatehouse and Armed Security, St. Louis",q:"warehouse security guards st louis",aud:"facility and operations managers in St. Louis",sample:{sites:"1 plant, gatehouse 24/7",pain:1}},
  health:{label:"Healthcare",prop:"Medical",
    line:"If you manage a medical facility in St. Louis and you're tired of meeting a new officer every few weeks, we want to walk your site with you and put the plan in writing.",
    head:"If you manage a medical facility in St. Louis, start here.",
    sub:"The same officers at your front desk, so your staff and patients know them.",open:"You manage a medical facility. Here's how we'd run your front desk.",ack:"You asked about security for your medical facility.",
    hook:"Still meeting a new officer at your front desk every few weeks?",g1:"Security for St. Louis Medical Facilities",q:"medical facility security officers st louis",aud:"practice and facility managers in St. Louis",sample:{sites:"1 clinic, front desk 6am to 10pm",pain:0}},
  armed:{label:"Armed officers",prop:"",
    line:"If your St. Louis property needs an armed officer at the door, we want to walk your site with you and put the plan in writing.",
    head:"If your St. Louis property needs an armed officer, start here.",
    sub:"Armed, uniformed, licensed officers for commercial sites, with a supervisor you can reach.",open:"You asked about armed officers. Here's how we staff an armed post.",ack:"You asked about armed officers.",
    hook:"Need an armed officer on site? Here's how a professional armed post runs.",g1:"Armed Security Officers St. Louis",q:"armed security guard company st louis",aud:"property and facility managers in St. Louis",sample:{sites:"1 building, armed officer at the entrance 6pm to 6am",pain:3}},
  firewatch:{label:"Fire watch",prop:"",url:"../fire-watch/",
    line:"Sprinkler or alarm system out of service? Your building may need a fire watch until it is fixed. Gateway officers walk the rounds and keep the written log.",
    head:"Sprinkler or alarm down? Start your fire watch here.",
    sub:"Licensed officers, day or night, who walk the rounds and keep the written log the fire marshal asks for.",open:"You asked about a fire watch. Here's how fast we can have an officer walking your building.",ack:"You asked about a fire watch.",
    hook:"Sprinkler or alarm down? Here's what the fire marshal expects tonight.",g1:"Fire Watch Officers St. Louis",q:"fire watch services st louis",aud:"property and facility managers in St. Louis",sample:{sites:"1 building, sprinkler system down, starting tonight",pain:4}}
};
/* The baton pass: every ad links to start/?s=<ad group>&c=<channel>. The page repeats the ad's promise in its headline,
   the line under it and the video's opening line; the thank-you and the first text and email open on it too.
   The same two values go to the lead form as ad_group and ad_channel, so the salesperson sees which ad the lead clicked. */
var DEFAULT_HEAD="If you manage security for a St. Louis property, start here.";
var PAINS=[
 {opt:"A different officer every few weeks",short:"a different officer every few weeks",reply:"You said a different officer every few weeks. That usually means nobody at the post knows your building or your people. With us, you meet the officer for your front desk before they start."},
 {opt:"Call-offs you hear about late",short:"call-offs",reply:"You said call-offs. Your posts may be covered most nights, but you hear about the misses after the shift starts, which makes it hard to fix a gap before a tenant calls you. With us, a supervisor fills an open post."},
 {opt:"Reports you have to chase",short:"reports you have to chase",reply:"You said reports. If you have to ask for them, you find out what happened days late. With us, a report is in your inbox every morning."},
 {opt:"None, I'm comparing options",short:"comparing options",reply:"You said you're comparing options. The quickest way to compare is a walk of your site and a plan in writing, whoever you hire."},
 {opt:"No security company yet",short:"no security company yet",reply:"You said you don't have a security company yet. We'd start with a walk of your site and a plan in writing."}
];
var ASK=" Want 15 minutes to go over your site?";
var VIDEO=["I'm [first name], [title] at Gateway Security. St. Louis-built, family-run.","If you're responsible for security at a building, a campus or a warehouse in St. Louis, you probably already have a security company, and you're probably the one managing it.","Here's how it starts: a short call, then a walk of your site, an honest read on your setup, whoever you hire.","Then a proposal in person, and a written plan.","And if you need cover tonight, for a fire watch or a gate, call us. We answer around the clock."];

var qs=new URLSearchParams(location.search);
function bag(){try{var o=JSON.parse(window.name||"{}");return o&&o.gw?o:{gw:1}}catch(e){return{gw:1}}}
function store(k,v){if(v===undefined){try{var r=sessionStorage.getItem(k);if(r!==null)return JSON.parse(r)}catch(e){}var b=bag();return b[k]===undefined?null:b[k]}
  try{sessionStorage.setItem(k,JSON.stringify(v))}catch(e){}try{var o=bag();o[k]=v;window.name=JSON.stringify(o)}catch(e2){}}
var segKey=SEG[qs.get("s")]?qs.get("s"):((store("gw-seg"))||null);
if(SEG[qs.get("s")])store("gw-seg",qs.get("s"));
var ch=qs.get("c")||store("gw-ch")||"";if(qs.get("c"))store("gw-ch",qs.get("c"));
var $=function(id){return document.getElementById(id)};
function el(tag,attrs,kids){var e=document.createElement(tag);if(attrs)for(var k in attrs){if(k==="text")e.textContent=attrs[k];else if(k==="on")for(var ev in attrs.on)e.addEventListener(ev,attrs.on[ev]);else e.setAttribute(k,attrs[k]);}(kids||[]).forEach(function(c){if(c)e.appendChild(typeof c==="string"?document.createTextNode(c):c)});return e}
function sample(k){var s=SEG[k||"pm"];return{name:"Dana",prop:s.prop||"Office",sites:s.sample.sites,pain:s.sample.pain,contract:"Later this year",email:"dana@sample-property.example",company:"Sample Property Group",phone:"314-555-0142",sample:true}}
function answers(){return store("gw-answers")||sample(segKey)}
function slots(){var out=[],d=new Date(),days=["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"],mon=["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"],times=["10:00 am","2:30 pm","9:00 am"],x=new Date(d.getTime());for(var i=0;i<3;i++){if(i!==1){x.setDate(x.getDate()+1);while(x.getDay()===0||x.getDay()===6)x.setDate(x.getDate()+1)}out.push(days[x.getDay()]+", "+mon[x.getMonth()]+" "+x.getDate()+" at "+times[i])}return out}
var page=document.body.getAttribute("data-page");

/* ---------- hub: the ads ---------- */
var HOOKS=[
 {a:"Universal",t:"If you manage security for a St. Louis property, this video is for you.",s:"pm"},
 {a:"Commercial",t:"If you manage a commercial building in St. Louis, this is for you.",s:"office"},
 {a:"Industrial",t:"If you run a warehouse or a plant in St. Louis, this is for you.",s:"industrial"},
 {a:"Healthcare",t:"If you manage a medical facility in St. Louis, this is for you.",s:"health"},
 {a:"Pain: turnover",t:"Still meeting a new officer at your front desk every few weeks?",s:"health"},
 {a:"Pain: call-offs",t:"Hearing about call-offs after the shift was supposed to start?",s:"industrial"},
 {a:"Pain: reports",t:"Still chasing your security company for reports?",s:"office"},
 {a:"Trigger: new building",t:"Just took over a St. Louis building? Get a second opinion on its security.",s:"pm"},
 {a:"Trigger: renewal",t:"Security contract up for renewal? Watch this before you sign again.",s:"pm"},
 {a:"Trigger: new location",t:"Opening a new location in St. Louis? Let's walk the site before day one.",s:"pm"},
 {a:"Process",t:"We walk your site, write the scope, staff the posts, and show you every shift.",s:"pm"},
 {a:"Second opinion",t:"Already have a security company? Here's what a second opinion looks like.",s:"pm"},
 {a:"Brand",t:"St. Louis-built. Family-run. Always answering. Here's what that looks like on your site.",s:"pm"},
 {a:"Services",t:"Armed or unarmed, a gatehouse or a front desk: here's how we'd staff your site.",s:"industrial"},
 {a:"Armed officers",t:"Need an armed officer on site? Here's how a professional armed post runs.",s:"armed"},
 {a:"Fire watch",t:"Sprinkler or alarm down? Here's what the fire marshal expects tonight.",s:"firewatch"},
 {a:"Old way, disowned",t:"Buying security shouldn't start with a tour of everything that could go wrong.",s:"pm"},
 {a:"Buyer's voice",t:"Ever looked at your front-desk officer and thought, “I haven't met this one”?",s:"pm"}
];
var TRIG={office:"If you just took over a building in St. Louis, we want to give you a second opinion on the security you inherited.",industrial:"If you're opening a new site in St. Louis, we want to walk it with you and staff the gate before day one.",health:"If your security contract is up for renewal, we want to give you a second opinion before you sign again.",pm:"If your security contract is up for renewal, we want to give you a second opinion before you sign again.",firewatch:"If your sprinkler or alarm system is down for repair, we can have a fire watch officer walking your building tonight.",armed:"If your property's risk just changed, we want to walk it with you and tell you honestly whether it needs an armed officer."};
if(page==="hub"){
  var cur=SEG[segKey]?segKey:"pm";
  var draw=function(){
    var tabs=$("tabs");tabs.textContent="";
    Object.keys(SEG).forEach(function(k){tabs.appendChild(el("button",{type:"button","class":"tab","aria-pressed":String(k===cur),text:SEG[k].label,on:{click:function(){cur=k;draw()}}}))});
    var s=SEG[cur],ads=$("ads");ads.textContent="";
    var href=function(c){return s.url?s.url+"?c="+c:"start/?s="+cur+"&c="+c};
    var who=function(sub){return el("div",{"class":"who"},[el("div",{"class":"logo",text:"G"}),el("div",null,[el("strong",{text:"Gateway Security"}),el("small",{text:sub})])])};
    var bar=function(cta){return el("div",{"class":"bar"},[el("span",{text:"Gateway Security · St. Louis"}),el("span",{"class":"go",text:cta||"Learn more"})])};
    ads.appendChild(el("div",{"class":"adwrap fade"},[el("h2",{text:"Facebook feed"}),el("a",{"class":"ad",href:href("meta")},[who("Sponsored"),el("div",{"class":"post",text:"Two and a half minutes on how we'd run your posts. No sales visit, no pressure."}),el("div",{"class":"blackcard",text:s.line}),bar("Learn more")])]));
    ads.appendChild(el("div",{"class":"adwrap fade"},[el("h2",{text:"Instagram Reels"}),el("a",{"class":"ad reel",href:href("meta")},[el("div",{"class":"reelcard"},[el("div",{"class":"reeltop"},[el("span",{"class":"logo sm",text:"G"}),el("b",{text:"Gateway Security"}),el("small",{text:"Sponsored"})]),el("div",{"class":"reelhook",text:s.hook}),el("div",{"class":"reelcap",text:"Owner on camera · 2:30 · captions on"}),el("div",{"class":"reelcta",text:"Learn more  ›"})])])]));
    ads.appendChild(el("div",{"class":"adwrap fade"},[el("h2",{text:"Google Search"}),el("a",{"class":"ad search",href:href("google")},[el("div",{"class":"query",text:s.q}),el("div",{"class":"sm",text:"Sponsored · Gateway Security"}),el("div",{"class":"t",text:s.g1+" | Get a Second Opinion | St. Louis-Built, Family-Run"}),el("div",{"class":"d",text:s.hook+" We walk your site with you and put the plan in writing. Watch how we run a post."}),el("div",{"class":"sitelinks"},[el("span",{text:"How we run a post"}),el("span",{text:"Switching without a gap"}),el("span",{text:"Daily reports"}),el("span",{text:"Explore your options"})])])]));
    ads.appendChild(el("div",{"class":"adwrap fade"},[el("h2",{text:"LinkedIn"}),el("a",{"class":"ad",href:href("linkedin")},[who("Promoted · shown to "+s.aud),el("div",{"class":"post",text:s.hook}),el("div",{"class":"blackcard",text:s.line}),bar("Learn more")])]));
    ads.appendChild(el("div",{"class":"adwrap fade"},[el("h2",{text:"LinkedIn · trigger event"}),el("a",{"class":"ad",href:href("linkedin")},[who("Promoted · job title: Property Manager, Facility Manager · St. Louis"),el("div",{"class":"blackcard",text:TRIG[cur]}),bar("Learn more")])]));
  };
  draw();
  var hb=$("hooks");if(hb){HOOKS.forEach(function(h,i){hb.appendChild(el("a",{"class":"hook",href:SEG[h.s].url?SEG[h.s].url+"?c=meta":"start/?s="+h.s+"&c=meta"},[el("span",{"class":"hn",text:"Ad "+(i+1)+" · "+h.a}),el("span",{"class":"ht",text:h.t})]))})}
}

/* ---------- landing page and form ---------- */
if(page==="start"){
  var s=SEG[segKey];
  $("headline").textContent=s?s.head:DEFAULT_HEAD;
  if(s&&s.sub&&$("sub"))$("sub").textContent=s.sub+" "+$("sub").textContent;
  if(s&&s.open){VIDEO=[s.open].concat(VIDEO);$("cap").textContent=s.open}
  var cap=$("cap"),play=$("play"),vt;
  play.addEventListener("click",function(){var i=0;play.hidden=true;cap.textContent="“"+VIDEO[0]+"”";clearInterval(vt);vt=setInterval(function(){i++;if(i>=VIDEO.length){clearInterval(vt);cap.textContent="Video 1 runs about two and a half minutes.";play.hidden=false;return}cap.textContent="“"+VIDEO[i]+"”"},3400)});
  var a=store("gw-answers")||{};if(a.sample)a={};if(s&&!a.prop)a.prop=s.prop;
  var step=0;
  var PROPS=["Office","Industrial or warehouse","Medical","Campus or school","Residential or HOA","Other"];
  var CONS=["In the next 90 days","Later this year","Month-to-month","Not sure"];
  function radios(name,legend,list,get,set){var fs=el("fieldset",null,[el("legend",{text:legend})]);list.forEach(function(o,n){var r=el("input",{type:"radio",name:name,id:name+n});r.checked=get()===(typeof o==="string"?o:n);var lab=el("label",{"class":"opt"+(r.checked?" sel":""),"for":name+n},[r,typeof o==="string"?o:o.opt]);r.addEventListener("change",function(){set(typeof o==="string"?o:n);var all=fs.querySelectorAll(".opt");for(var q=0;q<all.length;q++)all[q].className="opt";lab.className="opt sel"});fs.appendChild(lab)});return fs}
  var AC={name:"given-name",email:"email",company:"organization",phone:"tel"};
  function text(id,type,lab,key,ph,main){var i=el("input",{type:type,id:id,name:key,value:a[key]||"",placeholder:ph||"",autocomplete:AC[key]||"off"});if(type==="email"){i.setAttribute("inputmode","email");i.setAttribute("autocapitalize","none")}i.addEventListener("input",function(){a[key]=i.value});return [el("label",{"for":id,"class":main?"main":"sm",text:lab}),i]}
  var Q=[
    function(){return{c:text("f-name","text","First name?","name","",true),ok:function(){return (a.name||"").trim()}}},
    function(){return{c:[radios("prop",(a.name?a.name+", what":"What")+" kind of property?",PROPS,function(){return a.prop},function(v){a.prop=v})],note:s&&s.prop?"We filled this in from the ad you came from. Change it if it's wrong.":"So we know which posts to ask about.",ok:function(){return a.prop}}},
    function(){return{c:text("f-sites","text","How many sites, and what hours need coverage?","sites","e.g. 2 buildings, nights and weekends",true),note:"Rough is fine. Answer for a normal week.",ok:function(){return (a.sites||"").trim()}}},
    function(){return{c:[radios("pain","Which of these sounds most like your current setup?",PAINS,function(){return a.pain},function(v){a.pain=v})],note:"If it's more than one, pick the one that takes the most of your time.",ok:function(){return a.pain!=null}}},
    function(){return{c:[radios("con","When does your current contract come up?",CONS,function(){return a.contract},function(v){a.contract=v})],note:"This only changes when we follow up. The walk is the same either way.",ok:function(){return a.contract}}},
    function(){return{c:[el("p",{"class":"sm",text:"That's what we need to plan a walk of your site."})].concat(text("f-email","email","Where should we reach you? Email first.","email","",true)),ok:function(){return /.+@.+\..+/.test((a.email||"").trim())},bad:"Add an email we can reach you at."}},
    function(){return{c:text("f-co","text","Company or property name?","company","",true),ok:function(){return (a.company||"").trim()}}},
    function(){return{c:text("f-ph","tel","And the best phone number?","phone","",true).concat([el("p",{"class":"consent",text:"By sending this, you agree that Gateway Security may call and text you at this number about your request. Message and data rates may apply. Reply STOP to opt out."})]),ok:function(){return (a.phone||"").replace(/\D/g,"").length>=10},bad:"Add a 10-digit phone number so we can call you."}}
  ];
  function fit(){var b=$("book");if(!b)return;b.style.position="";var wide=window.matchMedia&&window.matchMedia("(min-width:901px)").matches;if(wide&&b.offsetHeight>window.innerHeight-48)b.style.position="static"}
  window.addEventListener("resize",fit);
  function drawForm(focus){
    var box=$("form");box.textContent="";var cur=Q[step](),last=step===Q.length-1;
    var warn=el("p",{"class":"warn",role:"status"});
    var f=el("form",{"class":"card fade",novalidate:""},[el("div",{"class":"count",text:"Step "+(step+1)+" of "+Q.length}),el("div",{"class":"prog"},[el("i",{style:"width:"+Math.round((step+1)/Q.length*100)+"%"})]),el("div",{"class":"q"},cur.c),cur.note?el("p",{"class":"sm",text:cur.note}):null,warn,el("div",{"class":"row"},[step>0?el("button",{type:"button","class":"btn line",text:"Back",on:{click:function(){step--;drawForm(true)}}}):el("span"),el("button",{type:"submit","class":"btn gold",text:last?"Send":"Next"})])]);
    f.addEventListener("submit",function(e){e.preventDefault();if(!cur.ok()){warn.textContent=cur.bad||"Answer this one to continue.";return}if(last){store("gw-answers",a);store("gw-booked",null);location.href="../thanks/"}else{step++;drawForm(true)}});
    box.appendChild(f);fit();if(focus){var first=f.querySelector("input");if(first&&first.type!=="radio")first.focus({preventScroll:true});$("book").scrollIntoView({block:"nearest"})}
  }
  if($("form"))drawForm(false);
  $("open").addEventListener("click",function(e){e.preventDefault();clearInterval(vt);$("book").scrollIntoView({behavior:"smooth",block:"start"});var i=$("form")&&$("form").querySelector("input");if(i)setTimeout(function(){i.focus({preventScroll:true})},350)});
  (function(){var box=$("cal");if(!box)return;var now=new Date(),y=now.getFullYear(),mo=now.getMonth(),mons=["January","February","March","April","May","June","July","August","September","October","November","December"];
    var open={},x=new Date(now.getTime()),n=0;while(n<4){x.setDate(x.getDate()+1);if(x.getDay()!==0&&x.getDay()!==6){if(x.getMonth()===mo)open[x.getDate()]=1;n++}}
    if(Object.keys(open).length<2){mo=(mo+1)%12;if(mo===0)y++;open={};x=new Date(y,mo,1);n=0;while(n<4){if(x.getDay()!==0&&x.getDay()!==6){open[x.getDate()]=1;n++}x.setDate(x.getDate()+1)}}
    var grid=el("div",{"class":"calgrid","aria-hidden":"true"});["S","M","T","W","T","F","S"].forEach(function(d){grid.appendChild(el("span",{"class":"dow",text:d}))});
    var first=new Date(y,mo,1).getDay(),days=new Date(y,mo+1,0).getDate();for(var i=0;i<first;i++)grid.appendChild(el("span"));
    for(var d=1;d<=days;d++)grid.appendChild(el("span",{"class":open[d]?"day on":"day",text:String(d)}));
    box.appendChild(el("div",{"class":"calhead"},[el("b",{text:mons[mo]+" "+y}),el("span",{text:"Times open this week"})]));
    box.appendChild(el("div",{"class":"calwrap"},[grid,el("div",{"class":"callock",text:"Answer a few short questions to pick a time."})]));
  })();
}

/* ---------- thank-you and booking ---------- */
if(page==="thanks"){
  var t=answers(),p=PAINS[t.pain]||PAINS[3];
  $("hello").textContent="Thanks, "+t.name+". We'll call you shortly.";
  var ts=SEG[segKey],tack=ts&&ts.ack?ts.ack+" ":"";
  $("reply").textContent=tack+p.reply+ASK;
  var drawSlots=function(){var b=store("gw-booked"),box=$("slots");box.textContent="";slots().forEach(function(x){box.appendChild(el("button",{type:"button","class":"slot","aria-pressed":String(b===x),text:x,on:{click:function(){store("gw-booked",x);drawSlots()}}}))});
    $("slotlabel").textContent=b?"You're booked: "+b:"Or pick a time that suits you:";
    $("booked").hidden=!b;if(b)$("booked").textContent="Booked. We've sent a confirmation with a short video on how we work.";};
  drawSlots();
  if(t.sample)$("samplenote").hidden=false;
}

/* ---------- every message the buyer gets ---------- */
if(page==="messages"){
  var m=answers(),mp=PAINS[m.pain]||PAINS[3],b=store("gw-booked")||slots()[0];
  var L=function(t){return el("span",{"class":"lnk",text:t})};
  var ms=SEG[segKey],mack=ms&&ms.ack?ms.ack+" ":"";
  var steps=[
   {when:"Under a minute after the form",kind:"Text",body:[mack+mp.reply+ASK+" ",L("Pick a time")]},
   {when:"Same minute",kind:"Email",subj:"Your security setup, "+m.name,body:["Hi "+m.name+",\n\n"+mack+mp.reply+"\n\nHere's a short video on how we work: ",L("Watch (2½ minutes)"),"\n\nIf it's easier than waiting for our call, ",L("pick a time here"),".\n\nGateway Security, St. Louis"]},
   {when:"Within 5 minutes · if they miss our call",kind:"Voicemail",body:["Hi "+m.name+", it's (salesperson) with Gateway Security here in St. Louis. You sent us "+m.sites+" and said "+mp.short+" sounded most like yours. That's what we'd look at first on a walk. I'll try you again this afternoon, or call me at this number."]},
   {when:"Right after the missed call",kind:"Text",body:["Sorry we missed you, "+m.name+". No need to call back. ",L("Pick a time"),", or reply here with what works."]},
   {when:"When they book",kind:"Text",body:["You're set for "+b+". Before we talk, here's how Gateway works, in two and a half minutes: ",L("Watch the video"),"\n\nReply with your site count and we'll come ready."]},
   {when:"The day before the call",kind:"Text",body:["Hi "+m.name+", a reminder that we're talking tomorrow: "+b+". If that no longer works, reply and we'll move it."]},
   {when:"If they haven't booked · next day",kind:"Text",body:["Hi "+m.name+", Gateway Security here. Still happy to look at "+mp.short+" with you. ",L("Pick a time"),", or reply with a day that works."]},
   {when:"If they still haven't booked · later that week",kind:"Email",subj:"Should we close this out?",body:["Hi "+m.name+",\n\nWe don't want to keep nudging if the timing is wrong. If "+(m.contract==="Later this year"?"closer to your renewal later this year":"a later date")+" is the better time, reply with a month and we'll check in then.\n\nGateway Security, St. Louis"]},
   {when:"After the site walk · with the proposal invite",kind:"Text",body:["Thanks for walking the site with us, "+m.name+". Before we sit down with the proposal, this covers what's in it and the questions most people ask: ",L("Watch Video 2")]},
   {when:"A month after the start · before the 30-day review",kind:"Text",body:["You're about a month in with us, "+m.name+". Here's what we'll cover at the review, so it takes twenty minutes: ",L("Watch Video 3"),"\n\nReply with the one thing you'd most like changed."]}
  ];
  var th=$("thread");
  steps.forEach(function(x){var cls=x.kind==="Email"?"kind email":x.kind==="Voicemail"?"kind vm":"kind";var body=el("div",{"class":x.kind==="Email"?"mail":"bubble"},(x.subj?[el("b",{"class":"subj",text:x.subj})]:[]).concat(x.body));th.appendChild(el("div",{"class":"step"},[el("div",{"class":"when"},[el("span",{"class":cls,text:x.kind}),x.when]),body]))});
  $("who").textContent=m.sample?"Shown with sample answers. Fill in the form to see them with your own.":"Written from the answers "+m.name+" just gave.";
}
})();

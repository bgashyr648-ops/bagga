'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');
let handler, meta, downloads = 0;
const commands = [{pattern:'ping'}, {pattern:'menu'}];
const originalLoad = Module._load;
Module._load = function(request, ...rest) {
  if (request === '../command') return {cmd:(m, f)=>{meta=m;handler=f;},commands};
  if (request === '@whiskeysockets/baileys') return {downloadContentFromMessage: async media => {
    downloads++; return (async function*(){for (const chunk of media.testChunks || [Buffer.from('mock')]) yield chunk;})();
  }};
  return originalLoad.call(this,request,...rest);
};
require('../plugins/channel-post.js'); Module._load = originalLoad;
const jid = '120363000000000001@newsletter';
const account = '15550001111@s.whatsapp.net';
let seq = 0;
function context({role='OWNER', self=true, own=account, from=account, args=['https://whatsapp.com/channel/Example123','hello'], message={conversation:'command'}, current=true, roleSequence} = {}) {
  let calls=0; const sent=[], replies=[];
  const conn={user:{id:own},_origNewsletterMetadata:async()=>({id:jid,viewer_metadata:{role:roleSequence ? roleSequence[Math.min(calls++,roleSequence.length-1)] : role}}),sendMessage:async(...x)=>{sent.push(x)}};
  if (!current) delete conn._origNewsletterMetadata;
  const mek={key:{id:String(++seq),fromMe:self,remoteJid:from},message};
  const ctx={from,args,reply:async x=>replies.push(x)};
  return {conn,mek,ctx,sent,replies,run:()=>handler(conn,mek,{},ctx)};
}
test('registers unique command without automatic reaction',()=>{assert.equal(meta.pattern,'chpost');assert.equal(meta.react,undefined)});
test('sends text only to verified channel on invoking socket',async()=>{let x=context();await x.run();assert.equal(x.sent.length,1);assert.deepEqual(x.sent[0],[jid,{text:'hello'}]);assert.match(x.replies[0],/request bhej/)});
test('never uses another session for a denied admin role',async()=>{let x=context({role:'SUBSCRIBER'});await x.run();assert.equal(x.sent.length,0);assert.match(x.replies[0],/permission/)});
test('rejects non-self and group commands before resolving metadata',async()=>{for (const cfg of [{self:false},{from:'120363000000000002@g.us'},{own:'15550002222@s.whatsapp.net'},{from:'15550001111@lid'}]) {let x=context(cfg);await x.run();assert.equal(x.sent.length,0);}});
test('accepts the exact own LID while keeping PN and LID namespaces distinct',async()=>{let x=context({from:'15550003333@lid'});x.conn.user.lid='15550003333:9@lid';await x.run();assert.equal(x.sent.length,1)});
test('rejects unsafe target and missing metadata API',async()=>{let a=context({args:['https://whatsapp.com.evil.invalid/channel/Example123','x']}),b=context({current:false});await a.run();await b.run();assert.equal(a.sent.length+b.sent.length,0);assert.match(b.replies[0],/API available nahi/)});
test('jid target must match fresh metadata identity',async()=>{let x=context({args:['120363000000000002@newsletter','hello']});await x.run();assert.equal(x.sent.length,0);assert.match(x.replies[0],/resolve nahi/)});
test('direct MP4 caption sends video buffer',async()=>{let x=context({args:['https://whatsapp.com/channel/Example123','caption'],message:{videoMessage:{fileLength:4,mimetype:'video/mp4'}}});await x.run();assert.equal(x.sent[0][1].caption,'caption');assert.ok(Buffer.isBuffer(x.sent[0][1].video))});
test('quoted audio and image send only supported MIME types',async()=>{for (const [field,type] of [['audioMessage','audio'],['imageMessage','image']]) {let x=context({args:['https://whatsapp.com/channel/Example123'],message:{extendedTextMessage:{contextInfo:{quotedMessage:{[field]:{fileLength:4,mimetype:type==='audio'?'audio/ogg; codecs=opus':'image/png'}}}}}});await x.run();assert.ok(Buffer.isBuffer(x.sent[0][1][type]));}});
test('view-once media and oversized media are refused',async()=>{let x=context({message:{extendedTextMessage:{contextInfo:{quotedMessage:{viewOnceMessage:{message:{imageMessage:{mimetype:'image/jpeg'}}}}}}}});await x.run();assert.equal(x.sent.length,0);let y=context({message:{videoMessage:{fileLength:32*1024*1024+1,mimetype:'video/mp4'}}});await y.run();assert.equal(y.sent.length,0);assert.match(y.replies[0],/32 MB/)});
test('enforces streaming limit even if length missing or forged',async()=>{let x=context({message:{videoMessage:{mimetype:'video/mp4',fileLength:1,testChunks:[Buffer.alloc(32*1024*1024),Buffer.alloc(1)]}}});await x.run();assert.equal(x.sent.length,0);assert.match(x.replies[0],/32 MB/)});
test('unknown or mislabelled media format is rejected',async()=>{let x=context({message:{videoMessage:{mimetype:'video/webm'}}});await x.run();assert.equal(x.sent.length,0);assert.match(x.replies[0],/MP4/)});
test('refuses audio captions',async()=>{let x=context({args:['https://whatsapp.com/channel/Example123','caption'],message:{extendedTextMessage:{contextInfo:{quotedMessage:{audioMessage:{mimetype:'audio/ogg'}}}}}});await x.run();assert.equal(x.sent.length,0);assert.match(x.replies[0],/caption/)});
test('checks fresh role again before publishing',async()=>{let x=context({roleSequence:['OWNER','OWNER','SUBSCRIBER']});await x.run();assert.equal(x.sent.length,0);assert.match(x.replies[0],/permission/)});
test('replayed command is not sent twice',async()=>{let x=context();await x.run();await x.run();assert.equal(x.sent.length,1);assert.match(x.replies[1],/duplicate/)});
test('publishes generated registered command names only on explicit request',async()=>{let x=context({args:['https://whatsapp.com/channel/Example123','--commands']});await x.run();assert.match(x.sent[0][1].text,/\.menu/);assert.match(x.sent[0][1].text,/\.ping/)});
test('send error does not cause an automatic retry',async()=>{let x=context(),calls=0;x.conn.sendMessage=async()=>{calls++;throw Error('network')};await x.run();assert.equal(calls,1);assert.match(x.replies[0],/confirm nahi/)});
test('uses configured prefix in the generated command listing',async()=>{let x=context({args:['https://whatsapp.com/channel/Example123','--commands']});x.ctx.userConfig={PREFIX:'!'};await x.run();assert.match(x.sent[0][1].text,/!menu/)});
test('does not accidentally send the caption when quoted media is unsupported',async()=>{let x=context({message:{extendedTextMessage:{contextInfo:{quotedMessage:{documentMessage:{mimetype:'application/pdf'}}}}}});await x.run();assert.equal(x.sent.length,0);assert.match(x.replies[0],/Sirf image/)});
test('limits concurrent processing without closing sessions',async()=>{let release;const gate=new Promise(r=>{release=r});let one=context(),two=context(),three=context();one.conn._origNewsletterMetadata=two.conn._origNewsletterMetadata=async()=>{await gate;return {id:jid,viewer_metadata:{role:'OWNER'}}};let p1=one.run(),p2=two.run();await new Promise(resolve=>setImmediate(resolve));await three.run();assert.match(three.replies[0],/busy/);assert.equal(three.sent.length,0);release();await Promise.all([p1,p2]);assert.equal(one.sent.length,1);assert.equal(two.sent.length,1)});

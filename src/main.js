'use strict';
const {Plugin, ItemView, Modal, Notice, PluginSettingTab, Setting, TFile, getAllTags, MarkdownRenderChild, MarkdownRenderer, Component, setIcon, MarkdownView, Keymap, normalizePath} = require('obsidian');
const { readLegacySettings, DraftStore, validSelection, captureReadingPosition, RandomSession, registerCommands, COMMANDS, modalKeyAction } = require('./workflow.js');
const VIEW = 'toast-learning-tracker';
const DEFAULTS = { include:'', exclude:'Templates, 模板, Daily Notes, 日记', autoInitialize:true, minDays:30, hideProperties:true, showToolbar:true, modalLearning:true, showNotice:true, showStatus:false, randomSkipToday:true, randomDeduplicate:true, randomOpen:'tab', draftEnabled:true, draftDelay:800 };
const KEYS = ['study_tracking','study_dates','study_initial_unknown','study_count','first_studied','last_studied','study_notes','study_note_stars'];
const own = (o,k)=>Object.prototype.hasOwnProperty.call(o,k);
function day(d=new Date()){return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;}
function dateKey(v){if(v instanceof Date && !isNaN(v))return v.toISOString().slice(0,10);if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v))throw Error('学习日期格式不正确');const d=new Date(v+'T00:00:00Z');if(isNaN(d)||d.toISOString().slice(0,10)!==v)throw Error('学习日期无效');return v;}
function dateDiff(a,b){return Math.round((Date.parse(b+'T00:00:00Z')-Date.parse(a+'T00:00:00Z'))/86400000);}
function parse(fm={}){
  const exists=own(fm,'study_dates')||own(fm,'study_initial_unknown');
  if(!exists && KEYS.some(k=>own(fm,k)))throw Error('存在同名旧属性，请先检查，插件不会覆盖');
  if(!exists)return {exists:false,tracking:false,dates:[],unknown:false,notes:[],stars:[],count:0,last:null};
  if(own(fm,'study_tracking')&&typeof fm.study_tracking!=='boolean')throw Error('study_tracking 必须为布尔值');
  if(own(fm,'study_initial_unknown')&&typeof fm.study_initial_unknown!=='boolean')throw Error('study_initial_unknown 必须为布尔值');
  if(own(fm,'study_dates')&&!Array.isArray(fm.study_dates))throw Error('study_dates 必须为日期列表');
  if(own(fm,'study_notes')&&(!Array.isArray(fm.study_notes)||fm.study_notes.some(n=>typeof n!=='string')))throw Error('study_notes 必须为文本列表');
  const dates=[...new Set((fm.study_dates||[]).map(dateKey))].sort(),unknown=fm.study_initial_unknown===true,notes=(fm.study_notes||[]).slice();
  const rawStars=fm.study_note_stars??[];if(!Array.isArray(rawStars)||rawStars.some(i=>!Number.isInteger(i)||i<0||i>=notes.length))throw Error('study_note_stars 必须为有效感悟索引列表');const stars=[...new Set(rawStars)].sort((a,b)=>a-b);
  if(dates.length+Number(unknown)<1)throw Error('学习记录为空，请检查属性');
  return {exists:true,tracking:fm.study_tracking!==false,dates,unknown,notes,stars,count:dates.length+Number(unknown),last:dates.at(-1)||null};
}
function write(fm,s){
  fm.study_tracking=s.tracking;fm.study_dates=s.dates;fm.study_initial_unknown=s.unknown;fm.study_count=s.dates.length+Number(s.unknown);
  if(s.dates.length&&!s.unknown)fm.first_studied=s.dates[0];else delete fm.first_studied;
  if(s.dates.length)fm.last_studied=s.dates.at(-1);else delete fm.last_studied;
  fm.study_notes=s.notes;if(s.stars.length)fm.study_note_stars=s.stars;else delete fm.study_note_stars;
}
function change(fm,action,today=day(),memo=''){
  const s=parse(fm);let out={changed:false,message:''};
  if(action==='init-new'||action==='init-old'){
    if(s.exists)return {changed:false,message:'已初始化'};
    s.exists=true;s.tracking=true;s.unknown=action==='init-old';s.dates=s.unknown?[]:[today];
    out={changed:true,message:'已初始化为 1 次'};
  }else if(action==='record'||action==='memo'){
    if(s.exists&&!s.tracking)throw Error('该笔记已停止追踪，请先恢复');
    if(!s.exists){s.exists=true;s.tracking=true;s.unknown=true;}
    const had=s.dates.includes(today);if(!had)s.dates.push(today);
    s.dates.sort();const value=memo.trim()?memo:'';
    if(value)s.notes.push(`${today} | ${value}`);
    if(had&&!value)return {changed:false,message:'今天已记录，不重复计数'};
    out={changed:true,message:had?'已追加今日感悟':'已记录本次学习'};
  }else if(action==='edit-note'||action==='delete-note'||action==='star-note'){
    if(!s.exists)throw Error('该笔记尚未初始化');
    const {index,expected,value}=memo||{};
    if(!Number.isInteger(index)||index<0||index>=s.notes.length||s.notes[index]!==expected)throw Error('历史感悟已变化，请重新打开历史记录');
    if(action==='star-note'){const had=s.stars.includes(index);s.stars=had?s.stars.filter(i=>i!==index):[...s.stars,index].sort((a,b)=>a-b);out={changed:true,message:had?'已取消星标':'已收藏感悟'};}
    else if(action==='delete-note'){s.notes.splice(index,1);s.stars=s.stars.filter(i=>i!==index).map(i=>i>index?i-1:i);out={changed:true,message:'已删除感悟，学习次数不变'};}
    else {const prefix=expected.match(/^\d{4}-\d{2}-\d{2} \| /);if(!prefix||typeof value!=='string'||!value.trim())throw Error('感悟不能为空或原记录格式异常');s.notes[index]=prefix[0]+value;out={changed:true,message:'已更新感悟，学习次数不变'};}
  }else if(action==='undo'){
    if(!s.exists||!s.dates.includes(today))throw Error('今天没有可撤销的记录');
    if(s.dates.length+Number(s.unknown)<=1)throw Error('首次学习记录不能撤销');
    s.dates=s.dates.filter(d=>d!==today);const kept=s.notes.map((n,i)=>({n,i})).filter(x=>!x.n.startsWith(today+' | '));s.stars=kept.flatMap((x,i)=>s.stars.includes(x.i)?[i]:[]);s.notes=kept.map(x=>x.n);
    out={changed:true,message:'已撤销今日学习及感悟'};
  }else if(action==='pause'||action==='resume'){
    if(!s.exists)throw Error('该笔记尚未初始化');s.tracking=action==='resume';out={changed:true,message:s.tracking?'已恢复追踪':'已停止追踪（历史保留）'};
  }else throw Error('未知操作');
  if(out.changed)write(fm,s);return out;
}
function folders(str){return String(str||'').split(/[,，\n]/).map(x=>x.trim().replace(/^\/+|\/+$/g,'')).filter(Boolean);}
function scope(path,settings){const match=f=>path===f||path.startsWith(f+'/');const inc=folders(settings.include),exc=folders(settings.exclude);return (!inc.length||inc.some(match))&&!exc.some(match);}
function el(parent,tag,text,cls){const node=parent.ownerDocument.createElement(tag);if(text!==undefined)node.textContent=text;if(cls)node.className=cls;parent.appendChild(node);return node;}
function btn(parent,label,fn,cls=''){const b=el(parent,'button',label,cls);b.addEventListener('click',fn);return b;}
function select(parent,options,value,onchange){const s=el(parent,'select');for(const [v,l] of options){const o=el(s,'option',l);o.value=v;}s.value=value;s.addEventListener('change',()=>onchange(s.value));return s;}
function learningPreview(s,today,created){
  if(s.exists)return {count:s.count+(s.dates.includes(today)?0:1),had:s.dates.includes(today)};
  return {count:created===today?1:2,had:created===today};
}
function reflectionRows(rows){return rows.filter(r=>r.s.exists&&!r.error).flatMap(r=>r.s.notes.map((raw,index)=>{const m=raw.match(/^(\d{4}-\d{2}-\d{2}) \| ([\s\S]*)$/);const d=m&&r.s.dates.includes(m[1])?m[1]:null;return {file:r.file,tags:r.tags,index,raw,date:d,body:m?m[2]:raw,number:d?r.s.dates.indexOf(d)+1+Number(r.s.unknown):null,star:r.s.stars.includes(index)};}));}
function filterReflections(rows,f,today){const q=(f.q||'').trim().toLowerCase();return rows.filter(r=>(!q||(`${r.file.path}\n${r.body}`).toLowerCase().includes(q))&&(f.tag==='all'||r.tags.includes(f.tag))&&(!f.star||r.star)&&(f.period==='all'||(r.date&&dateDiff(r.date,today)>=0&&dateDiff(r.date,today)<({today:1,week:7,month:30}[f.period]||1)))).sort((a,b)=>{if(!a.date||!b.date)return a.date?-1:b.date?1:a.file.path.localeCompare(b.file.path)||a.index-b.index;return (f.sort==='old'?a.date.localeCompare(b.date):b.date.localeCompare(a.date))||a.file.path.localeCompare(b.file.path)||(f.sort==='old'?a.index-b.index:b.index-a.index);});}
function filterNotes(rows, filters, today, minDays) {
  const query = filters.q.toLowerCase();
  const period = { today: 1, week: 7, month: 30 }[filters.period];
  const list = rows.filter(row => {
    if (row.error || (filters.tag !== 'all' && !row.tags.includes(filters.tag))) return false;
    if (filters.folder !== 'all' && (row.file.parent?.path || '/') !== filters.folder) return false;
    if (query && !row.file.path.toLowerCase().includes(query)) return false;
    if (period && !row.s.dates.some(date => {
      const age = dateDiff(date, today);
      return age >= 0 && age < period;
    })) return false;
    if (filters.count === 'untracked') return !row.s.exists;
    if (filters.count === 'paused') return row.s.exists && !row.s.tracking;
    if (!row.s.tracking) return false;
    if (filters.count === 'all') return true;
    if (filters.count === 'old') return row.days !== null && row.days >= minDays;
    if (filters.count === 'unknown') return row.days === null;
    if (filters.count === '5+') return row.s.count >= 5;
    return row.s.count === Number(filters.count);
  });
  return list.sort((a, b) => {
    if (filters.sort === 'name') return a.file.path.localeCompare(b.file.path);
    const byAge = (b.days ?? Infinity) - (a.days ?? Infinity);
    if (filters.sort === 'few') return a.s.count - b.s.count || byAge;
    return filters.sort === 'recent' ? -byAge : byAge;
  });
}
function randomCandidates(rows,today,skip=true){return rows.filter(r=>!r.error&&r.s.tracking&&(!skip||!r.s.dates.includes(today)));}
function exportMarkdown(rows){return '# 学习感悟汇总\n\n'+rows.map(r=>`## ${r.date||'日期未知'} · ${r.file.basename.replace(/\r?\n/g,' ')}\n\n来源：[[${r.file.path.replace(/\.md$/i,'')}]]${r.star?' · ★ 星标':''}${r.number?' · 第 '+r.number+' 次学习':''}\n\n${r.body}\n`).join('\n---\n\n');}
function iconButton(parent,icon,label,fn,cls=''){const b=btn(parent,undefined,fn,cls);b.type='button';const i=el(b,'span',undefined,'tlt-mini-icon');setIcon(i,icon);el(b,'span',label);return b;}
function renderMarkdown(app,body,target,path,owner){target.classList.add('tlt-markdown','markdown-rendered');target.addEventListener('click',e=>{const a=e.target?.closest?.('a.internal-link');if(a&&target.contains(a)&&!e.defaultPrevented){const link=a.getAttribute('data-href')||a.getAttribute('href');if(link){e.preventDefault();e.stopPropagation();void app.workspace.openLinkText(link,path||'',true);}}},true);if(!MarkdownRenderer?.render){target.textContent=body;return;}try{Promise.resolve(MarkdownRenderer.render(app,body,target,path||'',owner)).then(()=>{for(const box of target.querySelectorAll('input[type="checkbox"]'))box.disabled=true;}).catch(()=>{target.textContent=body;});}catch(e){target.textContent=body;}}
function newRenderOwner(){const c=new Component();c.load();return c;}
class TextModal extends Modal {
  constructor(app, title, description, onSubmit, options = {}) {
    super(app);
    Object.assign(this, { title, description, submit: onSubmit, options });
    this.saving = false;
    this.closed = false;
    this.committed = false;
  }

  onOpen() {
    const content = this.contentEl;
    content.empty();
    content.addClass('tlt-learning-modal');
    this.modalEl.addClass('tlt-editor-modal');
    el(content, 'h2', this.title);
    if (this.options.file) el(content, 'div', this.options.file, 'tlt-modal-file');
    if (this.options.preview) {
      const info = el(content, 'div', undefined, 'tlt-modal-info');
      const previewText = this.options.preview.had ? '今日已记录 · 补充感悟' : '第 ' + this.options.preview.count + ' 次学习';
      for (const [label, value] of [['学习日期', day()], ['本次学习', previewText]]) {
        const box = el(info, 'div');
        el(box, 'div', label, 'tlt-muted');
        el(box, 'strong', value);
      }
    }
    el(content, 'p', this.description, 'tlt-muted');
    el(content, 'div', this.options.optional ? '学习感悟（选填）' : '学习感悟');
    const tabs = el(content, 'div', undefined, 'tlt-editor-tabs');
    const toolbar = el(content, 'div', undefined, 'tlt-md-tools');
    const host = el(content, 'div', undefined, 'tlt-reflection-editor');
    const preview = el(content, 'div', undefined, 'tlt-md-preview');
    preview.hidden = true;

    this.initial = this.options.initial || '';
    const first = this.options.draft || { body: this.initial, anchor: this.initial.length, head: this.initial.length };
    const { createReflectionEditor } = require('./editor.ts');
    this.editor = createReflectionEditor(host, first, value => {
      if (!this.saving && !this.committed) this.options.onDraft?.(value);
    });

    const tools = [
      ['标题', '\n## ', '', '标题'], ['B', '**', '**', '加粗'], ['I', '*', '*', '斜体'],
      ['S', '~~', '~~', '删除线'], ['高亮', '==', '==', '高亮'], ['列表', '\n- ', '', '列表项'],
      ['编号', '\n1. ', '', '列表项'], ['待办', '\n- [ ] ', '', '待办'], ['引用', '\n> ', '', '引用'],
      ['代码', '\x60', '\x60', '代码'], ['代码块', '\n\x60\x60\x60\n', '\n\x60\x60\x60\n', '代码'],
      ['链接', '[', '](https://)', '链接'], ['双链', '[[', ']]', '笔记名称'],
      ['表格', '\n', '', '| 列1 | 列2 |\n| --- | --- |\n| 内容 | 内容 |'],
    ];
    for (const [label, before, after, hint] of tools) {
      btn(toolbar, label, () => this.editor.format(before, after, hint));
    }
    const edit = btn(tabs, '编辑', () => switchMode(false), 'mod-cta');
    const render = btn(tabs, '预览', () => switchMode(true));
    el(tabs, 'span', 'Markdown', 'tlt-muted');
    const switchMode = show => {
      this.previewOwner?.unload();
      this.previewOwner = null;
      preview.replaceChildren();
      preview.hidden = !show;
      host.hidden = toolbar.hidden = show;
      edit.classList.toggle('mod-cta', !show);
      render.classList.toggle('mod-cta', show);
      if (show) {
        this.previewOwner = newRenderOwner();
        renderMarkdown(this.app, this.editor.value().body || '（暂无感悟）', el(preview, 'div'), this.options.path, this.previewOwner);
      } else {
        this.editor.focus();
      }
    };
    const footer = el(content, 'div', undefined, 'tlt-modal-footer');
    const hint = this.options.draft ? '已恢复未提交草稿 · Ctrl / ⌘ + Enter 保存' : 'Ctrl / ⌘ + Enter 保存';
    const hintEl = el(footer, 'span', hint, 'tlt-muted');
    if (this.options.onClear) {
      btn(footer, '清除草稿', async () => {
        if (this.saving || this.editor.composing()) return;
        try {
          const cleared = this.options.onClear();
          this.editor.reset({ body: this.initial, anchor: this.initial.length, head: this.initial.length });
          hintEl.textContent = '草稿已清除 · Ctrl / ⌘ + Enter 保存';
          switchMode(false);
          await cleared;
        } catch (error) {
          new Notice('清除草稿失败：' + error.message);
        }
      });
    }
    const cancel = btn(footer, '关闭', () => this.close());
    const save = btn(footer, this.options.saveLabel || '保存学习记录', async () => {
      if (this.saving || this.closed || this.editor.composing()) return;
      const value = this.editor.value();
      if (!this.options.optional && !value.body.trim()) {
        new Notice('请先输入感悟');
        return;
      }
      this.saving = true;
      save.disabled = cancel.disabled = true;
      this.editor.setLocked(true);
      try {
        await this.options.beforeSave?.(value);
        this.committed = await this.submit(value.body);
        if (this.committed) {
          try {
            await this.options.afterSave?.();
          } catch {
            new Notice('学习记录已保存，草稿清理暂未写入磁盘');
          }
        }
      } catch (error) {
        new Notice('保存失败：' + error.message);
      } finally {
        this.saving = false;
        save.disabled = cancel.disabled = false;
        this.editor.setLocked(false);
        if (this.committed || this.unloading) this.close();
      }
    }, 'mod-cta');

    this.keyHandler = event => {
      const mod = Keymap.isModifier(event, 'Mod');
      const action = modalKeyAction(event, this.compositionActive || this.editor.composing(), mod);
      if (!action) return;
      event.stopPropagation();
      if (action === 'ime') return;
      event.preventDefault();
      if (action === 'save') save.click();
      if (action === 'close') this.close();
    };
    this.beginComposition = () => { this.compositionActive = true; };
    this.endComposition = () => { this.compositionActive = false; };
    this.modalEl.addEventListener('compositionstart', this.beginComposition, true);
    this.modalEl.addEventListener('compositionend', this.endComposition, true);
    this.modalEl.addEventListener('keydown', this.keyHandler, true);
    this.focusEditorOnOpen(host);
  }

  focusEditorOnOpen(host) {
    const document = host.ownerDocument;
    const win = document.defaultView;
    const opener = document.activeElement;
    const focus = () => {
      const active = document.activeElement;
      const withinOpeningModal = this.modalEl.contains(active) || active === opener || active === document.body;
      if (host.isConnected && !host.hidden && withinOpeningModal && !host.contains(active)) {
        this.editor.focus();
      }
    };
    focus();
    if (!win) return;

    // The host can apply its initial modal focus after onOpen returns.
    const retry = () => win.queueMicrotask(() => {
      if (this.cancelOpeningFocus === cancel) focus();
    });
    const onFocus = event => {
      if (!host.contains(event.target)) retry();
    };
    const cancel = () => {
      win.cancelAnimationFrame(frame);
      win.clearTimeout(timer);
      this.modalEl.removeEventListener('focusin', onFocus);
      this.modalEl.removeEventListener('pointerdown', cancel, true);
      this.modalEl.removeEventListener('keydown', cancel, true);
      this.cancelOpeningFocus = null;
    };
    const frame = win.requestAnimationFrame(focus);
    const timer = win.setTimeout(cancel, 250);
    this.cancelOpeningFocus = cancel;
    this.modalEl.addEventListener('focusin', onFocus);
    this.modalEl.addEventListener('pointerdown', cancel, true);
    this.modalEl.addEventListener('keydown', cancel, true);
    retry();
  }

  close() {
    if (!this.saving) super.close();
  }

  onClose() {
    this.closed = true;
    this.cancelOpeningFocus?.();
    this.modalEl.removeEventListener('keydown', this.keyHandler, true);
    this.modalEl.removeEventListener('compositionstart', this.beginComposition, true);
    this.modalEl.removeEventListener('compositionend', this.endComposition, true);
    this.previewOwner?.unload();
    this.editor?.destroy();
    this.contentEl.empty();
    this.options.onClose?.();
  }
}
class Confirm extends Modal{
  constructor(app,title,desc,items,action){super(app);Object.assign(this,{title,desc,items,action});}
  onOpen(){const c=this.contentEl;c.empty();el(c,'h2',this.title);el(c,'p',this.desc);if(this.items.length){const l=el(c,'ul',undefined,'tlt-preview');for(const i of this.items)el(l,'li',i);}const row=el(c,'div',undefined,'tlt-actions');btn(row,'取消',()=>this.close());btn(row,'确认执行',()=>{this.close();void this.action();},'mod-cta');}
  onClose(){this.contentEl.empty();}
}
class TrackerView extends ItemView{
  constructor(leaf,p){super(leaf);this.p=p;this.filters={count:'all',tag:'all',folder:'all',sort:'old',q:'',period:'all'};this.limit=100;this.tab='notes';this.rf={q:'',tag:'all',period:'all',sort:'new',group:'time',star:false};this.refLimit=60;}
  getViewType(){return VIEW;}getDisplayText(){return '知识学习中心';}getIcon(){return 'book-open-check';}
  async onOpen(){this.render();}async onClose(){this.mdOwner?.unload();this.mdOwner=null;this.contentEl.empty();}
  render(){
    this.mdOwner?.unload();this.mdOwner=null;
    const root=this.contentEl;const focused=root.ownerDocument.activeElement;const searchFocused=focused?.classList.contains('tlt-ref-search')&&root.contains(focused);const caret=searchFocused?focused.selectionStart:null;root.empty();root.addClass('tlt-root');const p=this.p,today=day(), rows=p.rows(),active=rows.filter(r=>r.s.tracking),untracked=rows.filter(r=>!r.s.exists&&!r.error),paused=rows.filter(r=>r.s.exists&&!r.s.tracking),errors=rows.filter(r=>r.error),tracked=active;
    const top=el(root,'div',undefined,'tlt-header');el(top,'h2','知识学习中心');el(top,'div','Toast · Learning Tracker','tlt-muted');
    const primary=el(root,'div',undefined,'tlt-top-actions');iconButton(primary,'shuffle','随机学习一篇',()=>p.randomStudy(),'mod-cta');iconButton(primary,'pen-line','学习感悟',()=>{this.tab='reflections';this.render();});
    const tabs=el(root,'div',undefined,'tlt-center-tabs');for(const [key,label] of [['notes','知识笔记'],['reflections','学习感悟']]){const b=btn(tabs,label,()=>{this.tab=key;this.render();},this.tab===key?'tlt-tab-active':'');b.setAttribute('aria-pressed',String(this.tab===key));}
    if(this.tab==='reflections'){this.renderReflections(root,rows);if(searchFocused){const input=root.querySelector('.tlt-ref-search');input?.focus();if(caret!==null)input?.setSelectionRange(caret,caret);}return;}
    const current=p.current();if(current){const box=el(root,'section',undefined,'tlt-current');el(box,'div','当前笔记 · '+current.basename,'tlt-title');const r=p.row(current);el(box,'div',r.error?r.error:r.s.exists?`学习 ${r.s.count} 次 · 最近 ${r.s.last||'未知'}${r.s.tracking?'':' · 已停止追踪'}`:'尚未初始化','tlt-muted');const a=el(box,'div',undefined,'tlt-actions');btn(a,'记录学习',()=>p.record(current),'mod-cta');btn(a,'查看记录',()=>p.history(current));}
    const stats=el(root,'div',undefined,'tlt-stats');for(const [label,value] of [['追踪笔记',tracked.length],['累计学习',tracked.reduce((a,r)=>a+r.s.count,0)],['仅学一次',tracked.filter(r=>r.s.count===1).length],[`${p.settings.minDays}天未学习`,tracked.filter(r=>r.days!==null&&r.days>=p.settings.minDays).length]]){const s=el(stats,'div',undefined,'tlt-stat');el(s,'div',label,'tlt-muted');el(s,'strong',String(value));}
    const status=el(root,'div',undefined,'tlt-actions');el(status,'span',`未初始化 ${untracked.length} · 已暂停 ${paused.length} · 属性异常 ${errors.length}`,'tlt-muted');btn(status,'批量初始化旧笔记',()=>p.bulk());if(errors.length)btn(status,'查看异常',()=>new Confirm(p.app,'属性异常','以下笔记未被修改。请检查同名属性。',errors.slice(0,100).map(r=>r.file.path+'：'+r.error),()=>{}).open());
    const dist=el(root,'section',undefined,'tlt-section');el(dist,'h3','学习次数分布');for(const [key,label] of [['1','1次'],['2','2次'],['3','3次'],['4','4次'],['5+','5次及以上']]){const n=tracked.filter(r=>key==='5+'?r.s.count>=5:r.s.count===Number(key)).length;const line=el(dist,'div',undefined,'tlt-dist');el(line,'span',label);const track=el(line,'div',undefined,'tlt-track');const bar=el(track,'div',undefined,'tlt-bar');bar.style.width=(tracked.length?n/tracked.length*100:0)+'%';el(line,'span',n+' 篇','tlt-muted');line.addEventListener('click',()=>{this.filters.count=key;this.limit=100;this.render();});}
    const heat=el(root,'section',undefined,'tlt-section');el(heat,'h3','学习热力图 · 最近 12 周');const daily=new Map();for(const r of rows.filter(r=>r.s.exists&&!r.error))for(const d of r.s.dates)daily.set(d,(daily.get(d)||0)+1);const hg=el(heat,'div',undefined,'tlt-heat');const now=new Date();now.setHours(12,0,0,0);const endOffset=(7-now.getDay())%7;for(let i=83-endOffset;i>=-endOffset;i--){const d=new Date(now);d.setDate(d.getDate()-i);const k=day(d),n=daily.get(k)||0;const cell=el(hg,'button',undefined,`tlt-cell tlt-level-${i<0?0:Math.min(n,4)}`);cell.title=i<0?'未来日期':`${k} · ${n} 篇`;cell.setAttribute('aria-label',cell.title);cell.disabled=i<0;cell.addEventListener('click',()=>p.daily(k));}el(heat,'div','仅统计真实日期；历史未知日期不计入热力图。','tlt-muted');
    const controls = el(root, 'section', undefined, 'tlt-section');
    el(controls, 'h3', '查漏补缺');
    const f = this.filters;
    const filterRow = el(controls, 'div', undefined, 'tlt-filters');
    const options = [
      ['all','全部追踪'], ['1','1 次'], ['2','2 次'], ['3','3 次'], ['4','4 次'], ['5+','≥5 次'],
      ['old', p.settings.minDays + ' 天未学'], ['unknown','最近日期未知'],
      ['untracked','未初始化'], ['paused','已暂停'],
    ];
    const changeFilter = (key, value) => {
      f[key] = value;
      this.limit = 100;
      drawNotes();
    };
    select(filterRow, options, f.count, value => changeFilter('count', value));
    const tags = [...new Set(rows.flatMap(row => row.tags))].sort();
    select(filterRow, [['all','全部标签'], ...tags.map(tag => [tag, tag])], f.tag, value => changeFilter('tag', value));
    const folders = [...new Set(rows.map(row => row.file.parent?.path || '/'))].sort();
    select(filterRow, [['all','全部文件夹'], ...folders.map(folder => [folder, folder])], f.folder, value => changeFilter('folder', value));
    const periods = [['all','全部日期'], ['today','今天学习'], ['week','最近7天学习'], ['month','最近30天学习']];
    select(filterRow, periods, f.period, value => changeFilter('period', value));
    const sorts = [['old','最久未学习'], ['few','次数从少到多'], ['recent','最近学习'], ['name','笔记名称']];
    select(filterRow, sorts, f.sort, value => changeFilter('sort', value));
    const search = el(filterRow, 'input');
    search.type = 'search';
    search.placeholder = '搜索笔记名称';
    search.value = f.q;
    search.addEventListener('change', () => changeFilter('q', search.value));
    search.addEventListener('keydown', event => {
      if (event.key === 'Enter' && !event.isComposing) changeFilter('q', search.value);
    });
    const actions = el(controls, 'div', undefined, 'tlt-actions');
    const total = el(actions, 'span', undefined, 'tlt-muted');
    btn(actions, '随机学习（当前筛选）', () => p.randomStudy({ ...f, q: search.value }));
    btn(actions, '重置筛选', () => {
      this.filters = { count:'all', tag:'all', folder:'all', sort:'old', q:'', period:'all' };
      this.limit = 100;
      this.render();
    });
    if (p.settings.randomDeduplicate) {
      btn(actions, '重新开始本轮', () => p.resetRandom(), 'tlt-link tlt-round-reset');
    }
    const results = el(controls, 'div');
    const drawNotes = () => {
      const list = filterNotes(rows, f, today, p.settings.minDays);
      total.textContent = '共 ' + list.length + ' 篇';
      results.replaceChildren();
      const scroll = el(results, 'div', undefined, 'tlt-table-wrap');
      const table = el(scroll, 'table', undefined, 'tlt-table');
      const head = el(el(table, 'thead'), 'tr');
      for (const label of ['笔记', '次数', '最近学习', '间隔', '操作']) el(head, 'th', label);
      const body = el(table, 'tbody');
      for (const row of list.slice(0, this.limit)) {
        const line = el(body, 'tr');
        const name = el(line, 'td');
        btn(name, row.file.basename, () => p.openNote(row.file), 'tlt-link');
        el(name, 'div', row.tags.join(' ') || row.file.parent?.path || '', 'tlt-muted');
        el(line, 'td', row.s.exists ? String(row.s.count) : '—');
        el(line, 'td', row.s.last || '未知');
        el(line, 'td', row.days === null ? '—' : row.days + '天');
        const buttons = el(line, 'td');
        btn(buttons, '记录', () => p.record(row.file));
        btn(buttons, '历史', () => p.history(row.file));
      }
      if (!list.length) el(results, 'p', '没有符合条件的笔记', 'tlt-muted');
      if (list.length > this.limit) btn(results, '加载更多', () => {
        this.limit += 100;
        drawNotes();
      });
    };
    drawNotes();
  }
  renderReflections(root,rows){const p=this.p,f=this.rf,all=reflectionRows(rows),today=day();const stats=el(root,'div',undefined,'tlt-stats');for(const [label,value] of [['累计感悟',all.length],['涉及笔记',new Set(all.map(r=>r.file.path)).size],['今日感悟',all.filter(r=>r.date===today).length],['星标感悟',all.filter(r=>r.star).length]]){const c=el(stats,'div',undefined,'tlt-stat');el(c,'div',label,'tlt-muted');el(c,'strong',String(value));}
    const controls=el(root,'section',undefined,'tlt-section');const q=el(controls,'input');q.type='search';q.className='tlt-ref-search';q.placeholder='搜索笔记名称或感悟全文…';q.value=f.q;const filters=el(controls,'div',undefined,'tlt-filters');const tags=[...new Set(all.flatMap(r=>r.tags))].sort();const update=(k,v)=>{f[k]=v;this.refLimit=60;draw();};select(filters,[['all','全部标签'],...tags.map(x=>[x,x])],f.tag,v=>update('tag',v));select(filters,[['all','全部日期'],['today','今天'],['week','最近7天'],['month','最近30天']],f.period,v=>update('period',v));select(filters,[['new','最新优先'],['old','最早优先']],f.sort,v=>update('sort',v));select(filters,[['time','按时间分组'],['note','按笔记分组']],f.group,v=>update('group',v));const star=el(filters,'label',undefined,'tlt-star-filter');const check=el(star,'input');check.type='checkbox';check.checked=f.star;el(star,'span','仅看星标');check.addEventListener('change',()=>update('star',check.checked));const actions=el(controls,'div',undefined,'tlt-actions');const total=el(actions,'span',undefined,'tlt-muted');const get=()=>filterReflections(all,f,today);btn(actions,'随机回顾感悟',()=>{const list=get();if(!list.length)return new Notice('没有符合条件的感悟');p.showReflection(list[Math.floor(Math.random()*list.length)]);});btn(actions,'导出 Markdown',()=>p.exportReflections(get()));btn(actions,'复制 Markdown',async()=>{const list=get();if(!list.length)return new Notice('没有可复制的感悟');try{await navigator.clipboard.writeText(exportMarkdown(list));new Notice('已复制感悟汇总');}catch(e){new Notice('复制失败，可使用导出 Markdown');}});btn(actions,'重置筛选',()=>{this.rf={q:'',tag:'all',period:'all',sort:'new',group:'time',star:false};this.refLimit=60;this.render();});const result=el(root,'div',undefined,'tlt-ref-results');
    const draw=()=>{this.mdOwner?.unload();this.mdOwner=newRenderOwner();result.replaceChildren();const list=get();total.textContent=`共 ${list.length} 条感悟`;const groups=new Map();for(const r of list.slice(0,this.refLimit)){const key=f.group==='note'?r.file.path:r.date||'日期未知';if(!groups.has(key))groups.set(key,[]);groups.get(key).push(r);}for(const [key,items] of groups){el(result,'h3',f.group==='note'?items[0].file.basename:key,'tlt-ref-group');for(const r of items){const card=el(result,'article',undefined,'tlt-ref-card');const head=el(card,'div',undefined,'tlt-ref-head');btn(head,r.file.basename,()=>p.openNote(r.file),'tlt-link');const starBtn=btn(head,r.star?'★ 已收藏':'☆ 收藏',()=>p.run(r.file,'star-note',{index:r.index,expected:r.raw}),r.star?'tlt-star-active':'tlt-star-button');starBtn.setAttribute('aria-pressed',String(r.star));el(card,'div',[r.date||'日期未知',r.number?'第 '+r.number+' 次学习':'',r.tags.join(' ')].filter(Boolean).join(' · '),'tlt-muted');const md=el(card,'div');renderMarkdown(p.app,r.body,md,r.file.path,this.mdOwner);const a=el(card,'div',undefined,'tlt-actions tlt-ref-actions');btn(a,'编辑',()=>p.editReflection(r));btn(a,'删除',()=>p.deleteReflection(r));btn(a,'打开原文',()=>p.openNote(r.file));}}if(!list.length)el(result,'p','没有符合条件的学习感悟','tlt-muted');if(list.length>this.refLimit)btn(result,'加载更多',()=>{this.refLimit+=60;draw();});};q.addEventListener('input',()=>update('q',q.value));draw();
  }
}
class TrackerSettings extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.p = plugin;
  }

  display() {
    const content = this.containerEl;
    const p = this.p;
    const settings = p.settings;
    content.empty();
    el(content, 'h2', 'Toast · 学习追踪设置');
    el(content, 'p', '建议先设置纳入范围，再批量初始化。空白纳入范围表示全库 Markdown。');
    const update = (key, value) => {
      settings[key] = value;
      void p.persist().catch(p.reportDataError);
    };
    const toggle = (key, name, desc) => new Setting(content).setName(name).setDesc(desc)
      .addToggle(control => control.setValue(settings[key]).onChange(value => update(key, value)));
    const number = (key, name, minimum, maximum) => new Setting(content).setName(name)
      .addText(control => control.setValue(String(settings[key])).onChange(value => {
        const parsed = Number(value);
        if (Number.isInteger(parsed) && parsed >= minimum && parsed <= maximum) update(key, parsed);
      }));
    for (const [key, name, desc] of [
      ['include', '纳入文件夹', '逗号分隔完整库内路径，如 Areas/知识, Resources'],
      ['exclude', '排除文件夹', '逗号分隔路径，排除优先'],
    ]) new Setting(content).setName(name).setDesc(desc)
      .addText(control => control.setValue(settings[key]).onChange(value => update(key, value)));
    toggle('autoInitialize', '新笔记自动计为首次学习', '仅插件运行时收到的创建事件。同步导入也可能触发。');
    number('minDays', '长期未学习阈值（天）', 1, 3650);

    el(content, 'h3', '外观与交互');
    toggle('hideProperties', '隐藏原始学习属性', '仅隐藏插件字段，保留原始数据、标签和其他属性。源码模式仍可编辑 YAML。');
    toggle('showToolbar', '显示笔记学习工具栏', '在笔记顶部显示学习次数、最近学习、记录和历史。');
    toggle('modalLearning', '弹窗记录学习', '控制笔记工具栏等记录入口。记录当前笔记学习命令始终打开弹窗。');
    toggle('showNotice', '显示保存成功提示', '错误仍会提示。');
    toggle('showStatus', '显示底部状态栏', '可作为顶部工具栏的备用入口。');

    el(content, 'h3', '键盘操作');
    el(content, 'p', '在 Obsidian 的设置 → 快捷键中搜索 Toast Learning Tracker，可查看和修改命令快捷键。');
    const list = el(content, 'ul');
    for (const { name, key, modifiers } of COMMANDS) {
      el(list, 'li', key ? name + ' · ' + [...modifiers, key].join(' + ') : name);
    }

    el(content, 'h3', '草稿');
    toggle('draftEnabled', '自动保存草稿', '每篇笔记保存一份未提交感悟，保存在当前库的插件配置中。');
    number('draftDelay', '自动保存间隔（300–5000 毫秒）', 300, 5000);
    new Setting(content).setName('清除当前笔记草稿')
      .addButton(button => button.setButtonText('清除').onClick(async () => {
        const file = p.current();
        if (!file) return void new Notice('请先打开一篇 Markdown 笔记');
        if (p.learningModals.has(file)) return void new Notice('请在打开的感悟窗口中清除草稿');
        const removed = p.drafts.remove(file.path);
        try {
          await p.drafts.flush();
          if (removed) new Notice('已清除当前笔记草稿');
        } catch (error) {
          p.reportDataError(error);
        }
      }));

    el(content, 'h3', '随机学习');
    new Setting(content).setName('随机打开方式').addDropdown(control => control
      .addOption('tab', '新标签页').addOption('current', '当前标签页')
      .setValue(settings.randomOpen).onChange(value => update('randomOpen', value)));
    toggle('randomSkipToday', '随机学习排除今日已学', '全局随机和筛选随机均生效。');
    toggle('randomDeduplicate', '本轮随机去重', '会话内共享抽取记录，重启后开始新一轮。');
    new Setting(content).setName('重新开始本轮').addButton(button => button.setButtonText('重新开始').onClick(() => p.resetRandom()));

    const migrationText = {
      copied: '已复制 V1.2 设置。旧插件文件和笔记保持原样。',
      existing: '已保留当前配置。若需导入 V1.2 设置，请按 README 手动处理。',
      missing: '未找到 V1.2 配置。',
      invalid: '无法读取 V1.2 配置。请保留原文件并查阅 README。',
      failed: 'V1.2 配置未写入磁盘。保存设置或重新启动后可重试。',
    };
    new Setting(content).setName('V1.2 配置迁移').setDesc(migrationText[p.migrationStatus]);
    new Setting(content).setName('初始化历史笔记').setDesc('先预览、再确认。未知历史日期保持未知。')
      .addButton(button => button.setButtonText('预览').onClick(() => p.bulk()));
  }
}

class LearningTracker extends Plugin{
  async onload(){await this.loadSettings();this.randomSession=new RandomSession();this.pending=new Map();this.timers=new Set();this.lastFile=null;this.dead=false;this.cache=new Map();this.created=new WeakMap();this.noteBars=new Map();this.learningModals=new Map();this.registerView(VIEW,leaf=>new TrackerView(leaf,this));this.addSettingTab(new TrackerSettings(this.app,this));this.registerMarkdownCodeBlockProcessor('toast-learning',(source,container,ctx)=>{const p=this;const f=this.app.vault.getAbstractFileByPath(ctx.sourcePath);if(!(f instanceof TFile))return;class InlineTracker extends MarkdownRenderChild{onload(){this.draw();this.registerEvent(p.app.metadataCache.on('changed',changed=>{if(changed===f)this.draw();}));}draw(){const c=this.containerEl;c.empty();c.addClass('tlt-inline');const r=p.row(f);el(c,'strong',r.error?'学习属性异常':r.s.exists?`学习 ${r.s.count} 次 · 最近 ${r.s.last||'未知'}`:'学习 · 未初始化');const a=el(c,'div',undefined,'tlt-actions');btn(a,'记录学习',()=>p.record(f),'mod-cta');btn(a,'学习记录',()=>p.history(f));}}ctx.addChild(new InlineTracker(container));});this.addRibbonIcon('book-open-check','Toast 学习中心',()=>this.dashboard());this.status=this.addStatusBarItem();this.status.addClass('tlt-status');this.status.setAttribute('role','button');this.status.setAttribute('tabindex','0');this.status.title='点击打开学习弹窗；命令面板查看更多';this.registerDomEvent(this.status,'click',()=>this.activeAction('record'));this.registerDomEvent(this.status,'keydown',e=>{if(e.key==='Enter')this.activeAction('record');});
    registerCommands(this);
    this.registerEvent(this.app.workspace.on('file-menu',(menu,f)=>{if(!this.allowed(f))return;menu.addItem(i=>i.setTitle('Toast：记录今日学习').setIcon('book-open-check').onClick(()=>this.record(f)));menu.addItem(i=>i.setTitle('Toast：添加学习感悟').setIcon('pen-line').onClick(()=>this.memo(f)));menu.addItem(i=>i.setTitle('Toast：查看学习记录').setIcon('history').onClick(()=>this.history(f)));}));this.registerEvent(this.app.workspace.on('layout-change',()=>this.refresh()));this.registerEvent(this.app.workspace.on('active-leaf-change',leaf=>{if(leaf?.view instanceof MarkdownView)this.lastMarkdownLeaf=leaf;this.refresh();}));this.registerEvent(this.app.workspace.on('file-open',f=>{if(f instanceof TFile&&f.extension==='md')this.lastFile=f;this.refresh();}));this.registerEvent(this.app.metadataCache.on('changed',f=>{this.cache.delete(f.path);this.refresh();}));this.registerEvent(this.app.vault.on('delete',f=>{this.cache.delete(f.path);if(this.lastFile===f)this.lastFile=null;this.refresh();}));this.registerEvent(this.app.vault.on('rename',(f,old)=>{this.cache.delete(old);this.drafts.rename(old,f.path);this.refresh();}));
    this.app.workspace.onLayoutReady(()=>{if(this.dead)return;this.lastFile=this.app.workspace.getActiveFile();const leaf=this.app.workspace.getMostRecentLeaf();if(leaf?.view instanceof MarkdownView)this.lastMarkdownLeaf=leaf;this.registerEvent(this.app.vault.on('create',f=>{if(!(f instanceof TFile)||f.extension!=='md')return;this.created.set(f,day());if(!this.settings.autoInitialize)return;const t=setTimeout(()=>{this.timers.delete(t);if(!this.dead&&this.settings.autoInitialize&&this.allowed(f)&&this.app.vault.getAbstractFileByPath(f.path)===f)void this.run(f,'init-new', '',true);},900);this.timers.add(t);}));this.refresh();});this.registerInterval(window.setInterval(()=>this.refresh(),60000));
  }
  onunload() {
    this.dead = true;
    clearTimeout(this.refreshTimer);
    for (const timer of this.timers) clearTimeout(timer);
    for (const [view] of this.noteBars) this.removeBar(view);
    for (const modal of this.learningModals.values()) {
      modal.unloading = true;
      modal.close();
    }
    this.learningModals.clear();
    void this.drafts.flush().catch(this.reportDataError);
    this.app.workspace.detachLeavesOfType(VIEW);
  }

  async loadSettings() {
    const { adapter, configDir } = this.app.vault;
    const dataPath = normalizePath(`${this.manifest.dir || `${configDir}/plugins/${this.manifest.id}`}/data.json`);
    this.reportDataError = error => new Notice('Toast 设置或草稿保存失败：' + error.message);
    let loaded;
    try {
      loaded = await this.loadData();
      // Preserve an existing file Obsidian could not parse.
      this.dataReadFailed = loaded == null && await adapter.exists(dataPath);
    } catch {
      this.dataReadFailed = true;
    }
    if (loaded != null && (typeof loaded !== 'object' || Array.isArray(loaded))) {
      this.dataReadFailed = true;
      loaded = null;
    }
    const { drafts, legacyMigration, ...settings } = loaded ?? {};
    this.settings = { ...DEFAULTS, ...settings };
    this.legacyMigration = legacyMigration;
    this.drafts = new DraftStore(drafts, () => this.persistData(), this.reportDataError);
    const result = await readLegacySettings(adapter, configDir, this.dataReadFailed ? {} : loaded, DEFAULTS, normalizePath);
    this.migrationStatus = legacyMigration === 'copied' ? 'copied' : result.status;
    if (result.status === 'copied') {
      Object.assign(this.settings, result.settings);
      this.legacyMigration = 'copied';
      try {
        await this.persistData();
      } catch (error) {
        this.migrationStatus = 'failed';
        this.reportDataError(error);
      }
    }
  }

  persistData() {
    const previous = this.dataWrite ?? Promise.resolve();
    this.dataWrite = previous.catch(() => {}).then(() => {
      if (this.dataReadFailed) throw Error('当前 data.json 无法读取，请先备份并修复该文件');
      return this.saveData({ ...this.settings, legacyMigration: this.legacyMigration, drafts: this.drafts.snapshot() });
    });
    return this.dataWrite;
  }

  async persist() {
    await this.persistData();
    this.refresh();
  }

  activeMarkdown() {
    const file = this.app.workspace.getActiveViewOfType(MarkdownView)?.file;
    return file instanceof TFile && file.extension === 'md' && this.app.vault.getAbstractFileByPath(file.path) === file ? file : null;
  }

  allowed(f){return f instanceof TFile&&f.extension==='md'&&scope(f.path,this.settings);}
  current(){const f=this.app.workspace.getActiveFile()||(this.app.workspace.getMostRecentLeaf()?.view?.getViewType()===VIEW?this.lastFile:null);return f instanceof TFile&&f.extension==='md'&&this.app.vault.getAbstractFileByPath(f.path)===f?f:null;}
  row(f){let fm=this.app.metadataCache.getFileCache(f)?.frontmatter||{};let s,error=null;try{s=parse(fm);}catch(e){error=e.message;s={exists:false,tracking:false,dates:[],notes:[],count:0,last:null};}const tags=getAllTags(this.app.metadataCache.getFileCache(f)||{})||[];return {file:f,s,error,tags:[...new Set(tags)].sort(),days:s.last?dateDiff(s.last,day()):null};}
  rows(){return this.app.vault.getMarkdownFiles().filter(f=>this.allowed(f)).map(f=>this.row(f));}
  removeBar(view){const old=this.noteBars.get(view);if(old?.bar)old.bar.remove();view.containerEl?.classList.remove('tlt-hide-properties','tlt-has-toolbar');this.noteBars.delete(view);}
  syncBars(){const leaves=this.app.workspace.getLeavesOfType('markdown');const live=new Set(leaves.map(l=>l.view));for(const [v] of this.noteBars)if(!live.has(v))this.removeBar(v);
    for(const leaf of leaves){const v=leaf.view,f=v.file,root=v.containerEl;if(!root)continue;const allowed=this.allowed(f),r=allowed?this.row(f):null;root.classList.toggle('tlt-hide-properties',!!(this.settings.hideProperties&&r?.s.exists&&!r.error));let old=this.noteBars.get(v);if(!old){old={bar:null};this.noteBars.set(v,old);}
      const host=root.querySelector('.view-header .view-actions');root.classList.toggle('tlt-has-toolbar',!!(allowed&&this.settings.showToolbar&&host));if(!allowed||!this.settings.showToolbar||!host){old.bar?.remove();old.bar=null;continue;}
      if(!old.bar||old.bar.parentElement!==host){old.bar?.remove();const bar=el(host,'div',undefined,'tlt-note-bar');host.prepend(bar);old.bar=bar;old.signature=null;}
      const today=day(),had=r.s.dates.includes(today),signature=JSON.stringify([f.path,r.error,r.s.count,r.s.last,r.s.tracking,had]);if(old.signature===signature)continue;old.signature=signature;const bar=old.bar;bar.replaceChildren();const state=el(bar,'span',r.error?'学习属性异常':r.s.exists?`已学习 ${r.s.count} 次`:'尚未初始化','tlt-note-count');state.title=r.error||'累计学习次数';if(r.s.last)el(bar,'span','最近 '+r.s.last.slice(5).replace('-','/'),'tlt-note-date');
      const record=btn(bar,undefined,()=>this.record(f),'tlt-note-record');record.type='button';record.setAttribute('aria-label',had?'补充感悟':'记录学习');record.title=had?'今日已学，补充感悟':'记录学习';const icon=el(record,'span',undefined,'tlt-mini-icon');setIcon(icon,had?'check-circle':'plus');el(record,'span',had?'补充感悟':'记录学习','tlt-record-label');record.disabled=!!r.error||(r.s.exists&&!r.s.tracking);
      const history=btn(bar,undefined,()=>this.history(f),'tlt-note-history');history.type='button';history.setAttribute('aria-label','查看学习历史');history.title='查看学习历史';const hi=el(history,'span',undefined,'tlt-mini-icon');setIcon(hi,'history');el(history,'span','学习历史','tlt-history-label');
    }
  }
  refresh(){if(this.dead)return;clearTimeout(this.refreshTimer);this.refreshTimer=setTimeout(()=>{if(this.dead)return;const f=this.current();this.syncBars();const activeView=this.app.workspace.getMostRecentLeaf()?.view;const fallback=!!(this.settings.showToolbar&&f&&this.allowed(f)&&activeView?.getViewType()==='markdown'&&!this.noteBars.get(activeView)?.bar);this.status.style.display=(this.settings.showStatus||fallback)?'':'none';if(f&&this.allowed(f)){const r=this.row(f);this.status.setText(r.error?'学习属性异常':r.s.exists?`学习 ${r.s.count} 次${r.s.dates.includes(day())?' · 今日已学':''}${r.s.tracking?'':' · 已暂停'}`:'学习 · 未初始化');}else this.status.setText('学习 · 请打开笔记');for(const l of this.app.workspace.getLeavesOfType(VIEW))if(l.view instanceof TrackerView)l.view.render();},80);}
  async run(file,action,memo='',quiet=false){if(!this.allowed(file)){if(!quiet)new Notice('该笔记不在学习追踪范围内');return false;}const key=file;const previous=this.pending.get(key)||Promise.resolve();const job=previous.catch(()=>{}).then(async()=>{if(this.dead)throw Error('插件已关闭');if(this.app.vault.getAbstractFileByPath(file.path)!==file)throw Error('笔记不存在');let result;await this.app.fileManager.processFrontMatter(file,fm=>{const created=this.created.get(file);if(created&&(action==='record'||action==='memo')&&!parse(fm).exists){change(fm,'init-new',created);}result=change(fm,action,action==='init-new'?(created||day()):day(),memo);});if(!quiet&&this.settings.showNotice)new Notice(result.message);this.refresh();return true;});this.pending.set(key,job);try{return await job;}catch(e){if(!quiet)new Notice('学习追踪：'+e.message,6000);else console.warn('Toast Learning Tracker',file.path,e);return false;}finally{if(this.pending.get(key)===job)this.pending.delete(key);}}
  activeAction(action) {
    const file = this.current();
    if (!file) return void new Notice('请先打开一篇 Markdown 笔记');
    this.noteAction(file, action);
  }

  noteAction(file, action) {
    if (!this.allowed(file)) return void new Notice('该笔记不在学习追踪范围内');
    if (action === 'record') return this.record(file);
    if (action === 'memo') return this.memo(file);
    if (action === 'history') return this.history(file);
    if (action === 'quick-record') return this.quickRecord(file);
    if (action === 'undo') {
      new Confirm(this.app, '撤销今日学习', '将删除今天的学习日期与当天感悟。首次学习记录不可撤销。', [], () => this.run(file, 'undo')).open();
      return;
    }
    void this.run(file, action);
  }

  globalAction(action) {
    if (action === 'random-study') return this.randomStudy();
    if (action === 'open-center') return this.dashboard();
    if (action === 'reset-random') return this.resetRandom();
    if (action === 'bulk-init') return this.bulk();
  }

  record(file) {
    if (this.settings.modalLearning) this.memo(file);
    else void this.quickRecord(file);
  }

  async quickRecord(file) {
    const restore = captureReadingPosition(this.app.workspace, file, () => !this.dead);
    if (await this.run(file, 'record')) restore(false);
  }

  memo(file) {
    if (!this.allowed(file)) return void new Notice('该笔记不在学习追踪范围内');
    const row = this.row(file);
    if (row.error || (row.s.exists && !row.s.tracking)) {
      return void new Notice(row.error || '该笔记已暂停追踪，请先恢复');
    }
    const preview = learningPreview(row.s, day(), this.created.get(file));
    this.openReflection(file, preview.had ? '补充今日感悟' : '记录本次学习',
      '保存时自动记录今天，同一天只累计一次。留空也可以保存。',
      value => this.run(file, 'record', value), { preview, optional: true });
  }

  openReflection(file, title, description, submit, options, target = null) {
    if (this.learningModals.has(file)) return;
    const initial = options.initial || '';
    const loaded = this.settings.draftEnabled ? this.drafts.get(file.path, target) : undefined;
    const restore = captureReadingPosition(this.app.workspace, file, () => !this.dead);
    const update = value => {
      if (this.settings.draftEnabled) this.drafts.update(file.path, target, initial, value, this.settings.draftDelay);
    };
    const clear = async () => {
      this.drafts.remove(file.path, target);
      await this.drafts.flush();
    };
    const modal = new TextModal(this.app, title, description, submit, {
      ...options,
      file: file.basename,
      path: file.path,
      draft: loaded ? { body: loaded.body, ...validSelection(loaded, loaded.body.length) } : undefined,
      onDraft: update,
      onClear: clear,
      beforeSave: async value => {
        update(value);
        if (this.settings.draftEnabled) await this.drafts.flush();
      },
      afterSave: clear,
      onClose: () => {
        this.learningModals.delete(file);
        void this.drafts.flush().catch(this.reportDataError);
        restore();
      },
    });
    this.learningModals.set(file, modal);
    modal.open();
  }
  history(f){const p=this;class History extends Modal{onOpen(){const c=this.contentEl;c.empty();c.addClass('tlt-learning-modal');const r=p.row(f);el(c,'h2','学习历史');el(c,'div',f.basename,'tlt-modal-file');if(r.error){el(c,'p',r.error);return;}if(!r.s.exists){el(c,'p','尚未初始化');btn(c,'记录学习',()=>{this.close();p.memo(f);},'mod-cta');return;}const stats=el(c,'div',undefined,'tlt-modal-info');for(const [label,value] of [['累计学习',r.s.count+' 次'],['学习感悟',r.s.notes.length+' 条'],['最近学习',r.s.last||'未知']]){const box=el(stats,'div');el(box,'div',label,'tlt-muted');el(box,'strong',value);}this.owner=newRenderOwner();const list=el(c,'div',undefined,'tlt-history-list');const renderNote=(index,n)=>{const item=el(list,'div',undefined,'tlt-history-item');renderMarkdown(p.app,n.slice(13),el(item,'div'),f.path,this.owner);const actions=el(item,'div',undefined,'tlt-history-actions');const isStar=r.s.stars.includes(index);const starBtn=btn(actions,isStar?'★ 已收藏':'☆ 收藏',async()=>{starBtn.disabled=true;const ok=await p.run(f,'star-note',{index,expected:n});if(ok){this.close();p.history(f);}else starBtn.disabled=false;},isStar?'tlt-star-active':'');btn(actions,'编辑',()=>{this.close();p.editReflection({file:f,index,raw:n,body:n.slice(13)});});btn(actions,'删除',()=>{this.close();new Confirm(p.app,'删除这条感悟？','仅删除感悟，保留学习日期及学习次数。',[n],()=>p.run(f,'delete-note',{index,expected:n})).open();});};for(const [i,d] of r.s.dates.slice().reverse().entries()){const heading=el(list,'div',undefined,'tlt-history-heading');el(heading,'strong',d);el(heading,'span',`第 ${r.s.count-i} 次学习`,'tlt-muted');let found=false;r.s.notes.forEach((n,index)=>{if(n.startsWith(d+' | ')){found=true;renderNote(index,n);}});if(!found)el(list,'p','无感悟','tlt-muted');}if(r.s.unknown)el(list,'p','首次学习 · 历史日期未知','tlt-muted');const a=el(c,'div',undefined,'tlt-actions');if(r.s.tracking)btn(a,'记录 / 补充感悟',()=>{this.close();p.memo(f);},'mod-cta');if(r.s.dates.includes(day())&&r.s.count>1)btn(a,'撤销今日',()=>{this.close();new Confirm(p.app,'撤销今日学习','删除今天的日期与感悟。首次记录不可撤销。',[],()=>p.run(f,'undo')).open();});btn(a,r.s.tracking?'暂停追踪':'恢复追踪',()=>{this.close();p.run(f,r.s.tracking?'pause':'resume');});}onClose(){this.owner?.unload();this.contentEl.empty();}}new History(this.app).open();}
  daily(d){const hits=this.rows().filter(r=>r.s.dates.includes(d));const p=this;class Daily extends Modal{onOpen(){const c=this.contentEl;c.empty();el(c,'h2',`${d} · ${hits.length} 篇学习笔记`);this.owner=newRenderOwner();for(const r of hits){const line=el(c,'div',undefined,'tlt-daily');btn(line,r.file.basename,()=>{this.close();p.openNote(r.file);},'tlt-link');for(const n of r.s.notes.filter(n=>n.startsWith(d+' | ')))renderMarkdown(p.app,n.slice(13),el(line,'div'),r.file.path,this.owner);}}onClose(){this.owner?.unload();this.contentEl.empty();}}new Daily(this.app).open();}
  async randomStudy(filters) {
    const today = day();
    const rows = this.rows();
    const filtered = filters ? filterNotes(rows, filters, today, this.settings.minDays) : rows;
    const candidates = randomCandidates(filtered, today, this.settings.randomSkipToday);
    try {
      const status = await this.randomSession.open(candidates, this.settings.randomDeduplicate, file => this.openRandomNote(file));
      if (status === 'finished') new Notice('本轮候选已抽完。可在「知识笔记 → 查漏补缺」重新开始本轮。');
      if (status === 'empty') new Notice('当前条件下没有可随机学习的笔记');
    } catch (error) {
      new Notice('随机学习打开失败：' + error.message);
    }
  }

  async openRandomNote(file) {
    const workspace = this.app.workspace;
    const current = workspace.getMostRecentLeaf();
    const prior = this.lastMarkdownLeaf;
    const inPlace = this.settings.randomOpen === 'current';
    let leaf;
    if (inPlace && current?.view instanceof MarkdownView) {
      leaf = current;
    } else if (inPlace && prior && workspace.getLeavesOfType('markdown').includes(prior)) {
      leaf = prior;
    } else {
      leaf = workspace.getLeaf('tab');
    }
    await leaf.openFile(file);
    workspace.setActiveLeaf(leaf, { focus: true });
  }

  resetRandom() {
    this.randomSession.reset();
    new Notice('已开始新一轮随机学习');
  }

  editReflection(reflection) {
    const { file, index, raw, body } = reflection;
    const target = { index, expected: raw };
    this.openReflection(file, '编辑学习感悟', '仅修改感悟，保留原学习日期、次数和星标。',
      value => this.run(file, 'edit-note', { ...target, value }),
      { initial: body, saveLabel: '保存修改' }, target);
  }
  deleteReflection(r){new Confirm(this.app,'删除这条感悟？','仅删除感悟，保留学习日期及学习次数。',[r.raw],()=>this.run(r.file,'delete-note',{index:r.index,expected:r.raw})).open();}
  showReflection(r){const p=this;class Reflection extends Modal{onOpen(){const c=this.contentEl;c.empty();c.addClass('tlt-learning-modal');el(c,'h2','随机回顾感悟');el(c,'div',r.file.basename,'tlt-modal-file');el(c,'div',r.date||'日期未知','tlt-muted');this.owner=newRenderOwner();renderMarkdown(p.app,r.body,el(c,'div'),r.file.path,this.owner);const a=el(c,'div',undefined,'tlt-actions');btn(a,'打开原文',()=>{this.close();p.openNote(r.file);});btn(a,'编辑感悟',()=>{this.close();p.editReflection(r);});btn(a,'关闭',()=>this.close(),'mod-cta');}onClose(){this.owner?.unload();this.contentEl.empty();}}new Reflection(this.app).open();}
  exportReflections(rows){if(!rows.length)return new Notice('没有可导出的感悟');const name=`Toast-学习感悟-${day()}.md`,text=exportMarkdown(rows);new Confirm(this.app,'导出学习感悟',`将当前筛选的 ${rows.length} 条感悟导出为 Markdown 文件。原笔记不会改变。`,[name],()=>{try{const doc=this.app.workspace.containerEl?.ownerDocument||document;const url=URL.createObjectURL(new Blob([text],{type:'text/markdown;charset=utf-8'}));const a=doc.createElement('a');a.href=url;a.download=name;doc.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);new Notice('已发起 Markdown 下载');}catch(e){new Notice('下载失败，请使用复制 Markdown');}}).open();}
  async openNote(f){await this.app.workspace.getLeaf('tab').openFile(f);}
  async dashboard(){let leaf=this.app.workspace.getLeavesOfType(VIEW)[0];if(!leaf){leaf=this.app.workspace.getLeaf('tab');await leaf.setViewState({type:VIEW,active:true});}await this.app.workspace.revealLeaf(leaf);}
  bulk(){if(this.bulkRunning){new Notice('已有批量初始化任务执行中');return;}const files=this.rows().filter(r=>!r.s.exists&&!r.error).map(r=>r.file);if(!files.length){new Notice('没有需要初始化的历史笔记');return;}new Confirm(this.app,'初始化历史笔记',`将为 ${files.length} 篇未追踪笔记添加学习属性，初始次数为1，日期未知。不会主动改正文。以下显示前20篇，建议先备份库。`,files.slice(0,20).map(f=>f.path),async()=>{if(this.bulkRunning)return;this.bulkRunning=true;let ok=0;try{for(const f of files){if(this.dead)break;if(await this.run(f,'init-old','',true))ok++;}}finally{this.bulkRunning=false;new Notice(`批量初始化：${ok}/${files.length} 已处理，未成功项可重新预览`,8000);this.refresh();}}).open();}
}
module.exports=LearningTracker;
// Export pure helpers for offline tests without changing Obsidian's default plugin export.
module.exports._test={day,dateKey,dateDiff,parse,write,change,scope,learningPreview,reflectionRows,filterReflections,randomCandidates,filterNotes,exportMarkdown,TextModal};

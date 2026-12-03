// A JNIEnv / JavaVM for the guest, backed by JS objects. The game's own Java glue is
// translated to JS classes registered with `jni.defineClass(name, impl)`.
import { Args, JValues, f32bits, bitsf32, bitsf64 } from './core.js';

const NAMES = ['reserved0', 'reserved1', 'reserved2', 'reserved3', 'GetVersion', 'DefineClass', 'FindClass', 'FromReflectedMethod',
	'FromReflectedField', 'ToReflectedMethod', 'GetSuperclass', 'IsAssignableFrom', 'ToReflectedField', 'Throw', 'ThrowNew',
	'ExceptionOccurred', 'ExceptionDescribe', 'ExceptionClear', 'FatalError', 'PushLocalFrame', 'PopLocalFrame', 'NewGlobalRef',
	'DeleteGlobalRef', 'DeleteLocalRef', 'IsSameObject', 'NewLocalRef', 'EnsureLocalCapacity', 'AllocObject', 'NewObject', 'NewObjectV',
	'NewObjectA', 'GetObjectClass', 'IsInstanceOf', 'GetMethodID'];
const T = ['Object', 'Boolean', 'Byte', 'Char', 'Short', 'Int', 'Long', 'Float', 'Double', 'Void'];
for (const t of T) NAMES.push(`Call${t}Method`, `Call${t}MethodV`, `Call${t}MethodA`);
for (const t of T) NAMES.push(`CallNonvirtual${t}Method`, `CallNonvirtual${t}MethodV`, `CallNonvirtual${t}MethodA`);
NAMES.push('GetFieldID');
for (const t of T.slice(0, 9)) NAMES.push(`Get${t}Field`);
for (const t of T.slice(0, 9)) NAMES.push(`Set${t}Field`);
NAMES.push('GetStaticMethodID');
for (const t of T) NAMES.push(`CallStatic${t}Method`, `CallStatic${t}MethodV`, `CallStatic${t}MethodA`);
NAMES.push('GetStaticFieldID');
for (const t of T.slice(0, 9)) NAMES.push(`GetStatic${t}Field`);
for (const t of T.slice(0, 9)) NAMES.push(`SetStatic${t}Field`);
NAMES.push('NewString', 'GetStringLength', 'GetStringChars', 'ReleaseStringChars', 'NewStringUTF', 'GetStringUTFLength', 'GetStringUTFChars',
	'ReleaseStringUTFChars', 'GetArrayLength', 'NewObjectArray', 'GetObjectArrayElement', 'SetObjectArrayElement');
const PT = ['Boolean', 'Byte', 'Char', 'Short', 'Int', 'Long', 'Float', 'Double'];
for (const t of PT) NAMES.push(`New${t}Array`);
for (const t of PT) NAMES.push(`Get${t}ArrayElements`);
for (const t of PT) NAMES.push(`Release${t}ArrayElements`);
for (const t of PT) NAMES.push(`Get${t}ArrayRegion`);
for (const t of PT) NAMES.push(`Set${t}ArrayRegion`);
NAMES.push('RegisterNatives', 'UnregisterNatives', 'MonitorEnter', 'MonitorExit', 'GetJavaVM', 'GetStringRegion', 'GetStringUTFRegion',
	'GetPrimitiveArrayCritical', 'ReleasePrimitiveArrayCritical', 'GetStringCritical', 'ReleaseStringCritical', 'NewWeakGlobalRef',
	'DeleteWeakGlobalRef', 'ExceptionCheck', 'NewDirectByteBuffer', 'GetDirectBufferAddress', 'GetDirectBufferCapacity', 'GetObjectRefType');
if (NAMES.length !== 233) throw new Error('JNI table has ' + NAMES.length + ' entries');

const ELEM = { Z: 1, B: 1, C: 2, S: 2, I: 4, J: 8, F: 4, D: 8 };
const PT_CODE = { Boolean: 'Z', Byte: 'B', Char: 'C', Short: 'S', Int: 'I', Long: 'J', Float: 'F', Double: 'D' };

export class JArray {
	constructor(jni, type, length) {
		this.type = type; this.length = length;
		if (ELEM[type]) { this.size = ELEM[type]; this.ptr = jni.e.malloc(Math.max(1, length * this.size)); jni.e.u8.fill(0, this.ptr, this.ptr + length * this.size); }
		else this.items = new Array(length).fill(null);
		this.refs = 0;
	}
	bytes(e) { return e.u8.subarray(this.ptr, this.ptr + this.length * this.size); }
}

// Java-side class model: impl = { super?, ctor?(self, ...args), methods: { 'name' or 'name(sig)': fn(self, ...args) },
//   statics: { ... }, fields: { name: value }, staticFields: { name: value } }
export class JClass {
	constructor(name, impl = {}) { this.name = name; this.impl = impl; this.statics = impl.staticFields ? { ...impl.staticFields } : {}; }
	find(name, sig, isStatic) {
		const tab = isStatic ? this.impl.statics : this.impl.methods;
		if (name === '<init>' && !isStatic) return this.impl.ctor || ((self) => {});
		if (tab) return tab[`${name}${sig}`] || tab[name] || null;
		return null;
	}
}
export class JObject {
	constructor(cls, fields = {}) { this.__class = cls; Object.assign(this, fields); }
}

export class JNI {
	constructor(emu) {
		this.e = emu;
		this.objs = [null];
		this.stable = new Map();
		this.free = [];
		this.frames = [];
		this.classes = new Map();
		this.mids = [null];
		this.fids = [null];
		this.pending = null;      // pending Java exception object
		this.warned = new Set();
		this.trace = false;
		const idx = NAMES.map(n => (n.startsWith('reserved') ? -1 : emu.register('jni:' + n, a => this.call(n, a))));
		const table = emu.table(idx);
		this.env = emu.malloc(4);
		emu.wr32(this.env, table);
		const vmIdx = [-1, -1, -1, 'DestroyJavaVM', 'AttachCurrentThread', 'DetachCurrentThread', 'GetEnv', 'AttachCurrentThreadAsDaemon']
			.map(n => (n === -1 ? -1 : emu.register('jvm:' + n, a => this.vmCall(n, a))));
		this.vm = emu.malloc(4);
		emu.wr32(this.vm, emu.table(vmIdx));
		// built-in Java library pieces
		this.defineClass('java/lang/Object', {});
		this.defineClass('java/lang/String', {
			methods: {
				length: (s) => s.length, 'getBytes()[B': (s) => this.byteArray(new TextEncoder().encode(s)),
				'getBytes(Ljava/lang/String;)[B': (s) => this.byteArray(new TextEncoder().encode(s)),
				toString: (s) => s, equals: (s, o) => s === o, hashCode: (s) => { let h = 0; for (let i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) | 0; return h; },
			},
		});
		this.defineClass('java/util/HashMap', {
			ctor: (self) => { self.map = new Map(); },
			methods: { put: (self, k, v) => { const o = self.map.get(k); self.map.set(k, v); return o ?? null; }, get: (self, k) => self.map.get(k) ?? null, size: (self) => self.map.size },
		});
		this.defineClass('java/util/Locale', {
			statics: { getDefault: () => this.newObject('java/util/Locale', { tag: this.locale || 'en_US' }) },
			methods: { toString: (self) => self.tag, getLanguage: (self) => self.tag.split('_')[0], getCountry: (self) => self.tag.split('_')[1] || '' },
		});
		this.defineClass('java/lang/Throwable', { methods: { toString: (self) => self.msg || 'exception', getMessage: (self) => self.msg || null } });
	}

	defineClass(name, impl) { const c = new JClass(name, impl); this.classes.set(name, c); return c; }
	newObject(cls, fields) { const c = typeof cls === 'string' ? this.classes.get(cls) || this.defineClass(cls, {}) : cls; return new JObject(c, fields); }
	byteArray(bytes) { const a = new JArray(this, 'B', bytes.length); this.e.u8.set(bytes, a.ptr); return a; }
	classOf(o) {
		if (o === null || o === undefined) return null;
		if (typeof o === 'string') return this.classes.get('java/lang/String');
		if (o instanceof JArray) return this.classes.get('[' + o.type) || this.defineClass('[' + o.type, {});
		if (o instanceof JClass) return this.classes.get('java/lang/Class') || this.defineClass('java/lang/Class', {});
		return o.__class;
	}

	// ---- references
	// Java objects and classes keep one handle for life: games of this era kept local refs
	// past their frame (old Android's local refs were plain pointers). Strings and arrays get
	// fresh handles that a frame pop or DeleteLocalRef releases.
	ref(o) {
		if (o === null || o === undefined) return 0;
		if (o instanceof JObject || o instanceof JClass) {
			let h = this.stable.get(o);
			if (!h) { h = this.objs.length * 4 + 1; this.objs.push(o); this.stable.set(o, h); }
			return h;
		}
		const k = this.free.length ? this.free.pop() : this.objs.length;
		this.objs[k] = o;
		if (o instanceof JArray) o.refs++;
		const h = k * 4 + 1; // odd handle values, never valid pointers
		if (this.frames.length) this.frames[this.frames.length - 1].push(h);
		return h;
	}
	gref(o) { const n = this.frames; this.frames = []; const h = this.ref(o); this.frames = n; return h; }
	obj(h) {
		if (!h) return null;
		const k = (h - 1) / 4;
		if (k !== (k | 0) || k <= 0 || k >= this.objs.length) { this.warn('bad-ref-' + h, `JNI: invalid reference ${h >>> 0}`); return null; }
		return this.objs[k];
	}
	unref(h) {
		if (!h) return;
		const k = (h - 1) / 4;
		if (k !== (k | 0) || k <= 0 || k >= this.objs.length) return;
		const o = this.objs[k];
		if (o === undefined || o instanceof JObject || o instanceof JClass) return;
		if (o instanceof JArray && --o.refs <= 0 && o.ptr && !o.pinned) { this.e.free(o.ptr); o.ptr = 0; }
		this.objs[k] = undefined;
		this.free.push(k);
	}
	pushFrame() { this.frames.push([]); }
	popFrame() { const f = this.frames.pop(); if (f) for (const h of f) this.unref(h); }

	warn(key, msg) { if (!this.warned.has(key)) { this.warned.add(key); this.e.log(msg); } }

	// ---- calling native methods from JS (Java -> C)
	native(sym, thiz, ...args) {
		const fn = this.e.sym(sym);
		if (!fn) throw new Error('native method missing: ' + sym);
		this.pushFrame();
		try {
			const words = [this.env, this.ref(thiz)];
			for (const v of args) {
				if (v instanceof Object && !(v.i64 !== undefined || v.f32 !== undefined || v.f64 !== undefined)) words.push(this.ref(v));
				else if (typeof v === 'string') words.push(this.ref(v));
				else words.push(v === null ? 0 : v);
			}
			const r = this.e.call(fn, words);
			if (this.pending) { this.e.log('JNI: native method left a pending exception: ' + (this.pending.msg || '')); this.pending = null; }
			return r;
		} finally {
			this.popFrame();
		}
	}

	// ---- signature-driven argument reading
	static parseSig(sig) {
		const params = []; let i = 1;
		while (sig[i] !== ')') {
			let s = i;
			while (sig[i] === '[') i++;
			if (sig[i] === 'L') i = sig.indexOf(';', i);
			i++;
			params.push(sig.slice(s, i));
		}
		return { params, ret: sig.slice(i + 1) };
	}
	readArgs(src, params) {
		return params.map(p => {
			switch (p) {
			case 'J': { const [lo, hi] = src.w64(); return (BigInt(hi) << 32n) | BigInt(lo); }
			case 'D': { const [lo, hi] = src.w64(); return bitsf64(lo, hi); }
			case 'F': {
				if (src.isJValue) return bitsf32(src.w());
				const [lo, hi] = src.w64(); return bitsf64(lo, hi); // varargs promote float to double
			}
			case 'Z': return (src.w() & 0xFF) !== 0;
			case 'B': return (src.w() << 24) >> 24;
			case 'C': return src.w() & 0xFFFF;
			case 'S': return (src.w() << 16) >> 16;
			case 'I': return src.w() | 0;
			default: return this.obj(src.w());
			}
		});
	}
	setRet(a, type, v) {
		switch (type[0]) {
		case 'V': return;
		case 'Z': a.ret(v ? 1 : 0); return;
		case 'B': case 'C': case 'S': case 'I': a.ret((v | 0) >>> 0); return;
		case 'J': { const b = BigInt.asUintN(64, BigInt(v || 0)); a.ret64(Number(b & 0xFFFFFFFFn), Number(b >> 32n)); return; }
		case 'F': a.retf(+v || 0); return;
		case 'D': a.retd(+v || 0); return;
		default: a.ret(this.ref(v === undefined ? null : v));
		}
	}

	invoke(m, self, args) {
		if (!m.fn) {
			this.warn('nomethod:' + m.cls.name + '.' + m.name + m.sig, `JNI: ${m.cls.name}.${m.name}${m.sig} is not translated (returns default)`);
			return undefined;
		}
		if (this.trace) this.e.log(`JNI call ${m.cls.name}.${m.name}${m.sig}`);
		return m.static ? m.fn(...args) : m.fn(self, ...args);
	}

	// ---- the JNI functions
	call(n, a) {
		const env = this;
		let m;
		if (n.startsWith('Call') || n.startsWith('NewObject')) {
			const isStatic = n.startsWith('CallStatic'), nonvirt = n.startsWith('CallNonvirtual');
			const mode = n.endsWith('V') ? 'V' : n.endsWith('A') ? 'A' : '';
			const objIdx = 1, midIdx = nonvirt ? 3 : 2, first = midIdx + 1;
			m = this.mids[a.u(midIdx) >>> 0];
			if (!m) { this.e.log(`JNI ${n}: bad method id ${a.u(midIdx)}`); a.ret(0); return; }
			const src = mode === 'V' ? a.vaList(a.u(first)) : mode === 'A' ? new JValues(this.e, a.u(first)) : a.va(first);
			const args = this.readArgs(src, m.params);
			if (n.startsWith('NewObject')) {
				const cls = this.obj(a.u(1));
				const o = new JObject(cls);
				this.invoke(m, o, args);
				a.ret(this.ref(o));
				return;
			}
			const self = isStatic ? null : this.obj(a.u(objIdx));
			let r;
			try { r = this.invoke(m, self, args); } catch (e) { this.e.log(`Java ${m.cls.name}.${m.name} threw: ${e && e.stack || e}`); this.pending = { msg: String(e) }; r = undefined; }
			this.setRet(a, m.ret, r);
			return;
		}
		const fieldOp = /^(Get|Set)(Static)?(Object|Boolean|Byte|Char|Short|Int|Long|Float|Double)Field$/.exec(n);
		if (fieldOp) {
			const [, gs, st, ty] = fieldOp;
			const f = this.fids[a.u(2) >>> 0];
			if (!f) { a.ret(0); return; }
			const holder = st ? f.cls.statics : this.obj(a.u(1));
			if (gs === 'Get') { this.setRet(a, f.sig, holder ? holder[f.name] : undefined); return; }
			let v;
			if (ty === 'Long' || ty === 'Double') { const src = a.va(3); const [lo, hi] = src.w64(); v = ty === 'Long' ? (BigInt(hi) << 32n) | BigInt(lo) : bitsf64(lo, hi); }
			else if (ty === 'Float') v = a.f(3);
			else if (ty === 'Object') v = this.obj(a.u(3));
			else v = a.i(3);
			if (holder) holder[f.name] = v;
			return;
		}
		const arrNew = /^New(Boolean|Byte|Char|Short|Int|Long|Float|Double)Array$/.exec(n);
		if (arrNew) { a.ret(this.ref(new JArray(this, PT_CODE[arrNew[1]], a.i(1)))); return; }
		const arrEl = /^(Get|Release)(Boolean|Byte|Char|Short|Int|Long|Float|Double)ArrayElements$/.exec(n);
		if (arrEl) {
			const arr = this.obj(a.u(1));
			if (arrEl[1] === 'Get') { if (a.u(2)) this.e.u8[a.u(2)] = 0; a.ret(arr ? arr.ptr : 0); }
			return; // elements are the array's own memory: nothing to copy back
		}
		const arrRg = /^(Get|Set)(Boolean|Byte|Char|Short|Int|Long|Float|Double)ArrayRegion$/.exec(n);
		if (arrRg) {
			const arr = this.obj(a.u(1)); const start = a.i(2), len = a.i(3), buf = a.u(4);
			if (!arr) return;
			const sz = arr.size;
			if (start < 0 || len < 0 || start + len > arr.length) { this.pending = { msg: 'ArrayIndexOutOfBoundsException' }; return; }
			if (arrRg[1] === 'Get') this.e.u8.copyWithin(buf, arr.ptr + start * sz, arr.ptr + (start + len) * sz);
			else this.e.u8.copyWithin(arr.ptr + start * sz, buf, buf + len * sz);
			return;
		}
		switch (n) {
		case 'GetVersion': a.ret(0x00010006); return;
		case 'FindClass': {
			const name = a.s(1);
			let c = this.classes.get(name);
			if (!c) { this.warn('class:' + name, `JNI: FindClass(${name}) - not translated, using an empty stand-in`); c = this.defineClass(name, {}); }
			a.ret(this.ref(c)); return;
		}
		case 'GetSuperclass': a.ret(0); return;
		case 'IsAssignableFrom': a.ret(1); return;
		case 'Throw': case 'ThrowNew': this.pending = { msg: n === 'ThrowNew' ? a.s(2) : 'thrown' }; a.ret(0); return;
		case 'ExceptionOccurred': a.ret(this.pending ? this.ref(this.newObject('java/lang/Throwable', { msg: this.pending.msg })) : 0); return;
		case 'ExceptionCheck': a.ret(this.pending ? 1 : 0); return;
		case 'ExceptionDescribe': if (this.pending) this.e.log('Java exception: ' + this.pending.msg); return;
		case 'ExceptionClear': this.pending = null; return;
		case 'FatalError': throw new Error('JNI FatalError: ' + a.s(1));
		case 'PushLocalFrame': this.pushFrame(); a.ret(0); return;
		case 'PopLocalFrame': { const keep = this.obj(a.u(1)); this.popFrame(); a.ret(this.ref(keep)); return; }
		case 'NewGlobalRef': case 'NewWeakGlobalRef': a.ret(this.gref(this.obj(a.u(1)))); return;
		case 'NewLocalRef': a.ret(this.ref(this.obj(a.u(1)))); return;
		case 'DeleteGlobalRef': case 'DeleteLocalRef': case 'DeleteWeakGlobalRef': this.unref(a.u(1)); return;
		case 'IsSameObject': a.ret(this.obj(a.u(1)) === this.obj(a.u(2)) ? 1 : 0); return;
		case 'EnsureLocalCapacity': a.ret(0); return;
		case 'AllocObject': a.ret(this.ref(new JObject(this.obj(a.u(1))))); return;
		case 'GetObjectClass': a.ret(this.ref(this.classOf(this.obj(a.u(1))))); return;
		case 'IsInstanceOf': { const o = this.obj(a.u(1)), c = this.obj(a.u(2)); a.ret(o && this.classOf(o) === c ? 1 : 0); return; }
		case 'GetMethodID': case 'GetStaticMethodID': {
			const cls = this.obj(a.u(1)), name = a.s(2), sig = a.s(3);
			if (!cls) { a.ret(0); return; }
			const st = n === 'GetStaticMethodID';
			const { params, ret } = JNI.parseSig(sig);
			const fn = cls.find(name, sig, st);
			if (!fn) this.warn('nomid:' + cls.name + name + sig, `JNI: ${cls.name}.${name}${sig} not translated`);
			this.mids.push({ cls, name, sig, params, ret, static: st, fn });
			a.ret(this.mids.length - 1); return;
		}
		case 'GetFieldID': case 'GetStaticFieldID': {
			const cls = this.obj(a.u(1));
			this.fids.push({ cls, name: a.s(2), sig: a.s(3) });
			a.ret(this.fids.length - 1); return;
		}
		case 'NewStringUTF': { const p = a.u(1); a.ret(p ? this.ref(this.e.str(p)) : 0); return; }
		case 'NewString': { const p = a.u(1), len = a.i(2); let s = ''; for (let i = 0; i < len; i++) s += String.fromCharCode(this.e.M.HEAPU16[(p >>> 1) + i]); a.ret(this.ref(s)); return; }
		case 'GetStringLength': { const s = this.obj(a.u(1)); a.ret(s ? s.length : 0); return; }
		case 'GetStringUTFLength': { const s = this.obj(a.u(1)); a.ret(s ? new TextEncoder().encode(s).length : 0); return; }
		case 'GetStringUTFChars': case 'GetStringCritical': case 'GetStringChars': {
			const s = this.obj(a.u(1)) ?? '';
			if (n === 'GetStringUTFChars') { a.ret(this.e.cstr(s)); }
			else { const p = this.e.malloc(s.length * 2 + 2); for (let i = 0; i < s.length; i++) this.e.M.HEAPU16[(p >>> 1) + i] = s.charCodeAt(i); this.e.M.HEAPU16[(p >>> 1) + s.length] = 0; a.ret(p); }
			if (a.u(2)) this.e.u8[a.u(2)] = 1;
			return;
		}
		case 'ReleaseStringUTFChars': case 'ReleaseStringChars': case 'ReleaseStringCritical': this.e.free(a.u(2)); return;
		case 'GetStringRegion': { const s = this.obj(a.u(1)) ?? ''; const st = a.i(2), len = a.i(3), buf = a.u(4); for (let i = 0; i < len; i++) this.e.M.HEAPU16[(buf >>> 1) + i] = s.charCodeAt(st + i); return; }
		case 'GetStringUTFRegion': { const s = (this.obj(a.u(1)) ?? '').substr(a.i(2), a.i(3)); const b = new TextEncoder().encode(s); this.e.u8.set(b, a.u(4)); this.e.u8[a.u(4) + b.length] = 0; return; }
		case 'GetArrayLength': { const arr = this.obj(a.u(1)); a.ret(arr ? arr.length : 0); return; }
		case 'NewObjectArray': { const arr = new JArray(this, 'L', a.i(1)); const init = this.obj(a.u(3)); arr.items.fill(init); a.ret(this.ref(arr)); return; }
		case 'GetObjectArrayElement': { const arr = this.obj(a.u(1)); a.ret(this.ref(arr ? arr.items[a.i(2)] : null)); return; }
		case 'SetObjectArrayElement': { const arr = this.obj(a.u(1)); if (arr) arr.items[a.i(2)] = this.obj(a.u(3)); return; }
		case 'GetPrimitiveArrayCritical': { const arr = this.obj(a.u(1)); if (a.u(2)) this.e.u8[a.u(2)] = 0; a.ret(arr ? arr.ptr : 0); return; }
		case 'ReleasePrimitiveArrayCritical': return;
		case 'RegisterNatives': {
			const cls = this.obj(a.u(1)), p = a.u(2), cnt = a.i(3);
			cls.natives ||= {};
			for (let i = 0; i < cnt; i++) {
				const name = this.e.str(this.e.rd32(p + 12 * i)), sig = this.e.str(this.e.rd32(p + 12 * i + 4)), fn = this.e.rd32(p + 12 * i + 8);
				cls.natives[name] = cls.natives[name + sig] = fn;
			}
			a.ret(0); return;
		}
		case 'UnregisterNatives': a.ret(0); return;
		case 'MonitorEnter': case 'MonitorExit': a.ret(0); return;
		case 'GetJavaVM': this.e.wr32(a.u(1), this.vm); a.ret(0); return;
		case 'NewDirectByteBuffer': a.ret(this.ref(this.newObject('java/nio/ByteBuffer', { ptr: a.u(1), cap: a.u(2) }))); return;
		case 'GetDirectBufferAddress': { const b = this.obj(a.u(1)); a.ret(b ? b.ptr : 0); return; }
		case 'GetDirectBufferCapacity': { const b = this.obj(a.u(1)); a.ret(b ? b.cap : 0); return; }
		case 'GetObjectRefType': a.ret(1); return;
		}
		this.warn('jni:' + n, `JNI function ${n} is not implemented`);
		a.ret(0);
	}

	vmCall(n, a) {
		switch (n) {
		case 'GetEnv': case 'AttachCurrentThread': case 'AttachCurrentThreadAsDaemon': this.e.wr32(a.u(1), this.env); a.ret(0); return;
		default: a.ret(0);
		}
	}
}

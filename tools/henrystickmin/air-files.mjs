const FILE_NS = "mcweb.filesystem";
const encode = (n) => {
	const bytes = [];
	while (n >= 128) { bytes.push((n & 127) | 128); n >>>= 7; }
	return [...bytes, n];
};
const utf8 = (text) => {
	const bytes = Buffer.from(text);
	return [...encode(bytes.length), ...bytes];
};

// The collection uses the synchronous portion of Adobe AIR's filesystem API.
// Compile that small interface to AVM2 instructions backed by SharedObject.
export function airFileTag(resources) {
	const strings = [null];
	const namespaces = [null];
	const names = [null];
	const intern = (table, value) => {
		const found = table.indexOf(value);
		if (found >= 0) return found;
		return table.push(value) - 1;
	};
	const str = (s) => intern(strings, s);
	const ns = (s) => intern(namespaces, str(s));
	const q = (name, pkg = "") => intern(names, ns(pkg) + ":" + str(name));
	const op = (code, ...operands) => [code, ...operands.flatMap(encode)];
	const lex = (name, pkg) => op(0x60, q(name, pkg));
	const get = (name) => op(0x66, q(name));
	const set = (name) => op(0x61, q(name));
	const text = (s) => op(0x2c, str(s));
	const call = (name, count = 0) => op(0x46, q(name), count);
	const callVoid = (name, count = 0) => op(0x4f, q(name), count);
	const make = (name, pkg, count) => [op(0x5d, q(name, pkg)), op(0x4a, q(name, pkg), count)];
	const L0 = 0xd0, L1 = 0xd1, L2 = 0xd2, L3 = 0xd3, RET = 0x48, VOID = 0x47;
	const pkg = FILE_NS;
	const methods = [];
	const classes = [];
	const addMethod = (args, code, optional = []) => {
		const index = methods.length;
		methods.push({ args, code: Buffer.from(code.flat(Infinity)), optional });
		return index;
	};
	const slot = (name, kind, method) => [encode(q(name)), kind, 0, encode(method)];
	const cls = (name, ctor, count = 0, optional = [], setup = [VOID]) => {
		const instance = [];
		const statics = [];
		const klass = {
			id: q(name, pkg), instance, statics,
			init: addMethod(count, [L0, 0x30, L0, 0x49, 0, ctor], optional),
			cinit: addMethod(0, [L0, 0x30, setup]),
			method(name, args, code, { kind = 1, isStatic = false, optional = [] } = {}) {
				(isStatic ? statics : instance).push(slot(name, kind, addMethod(args, [L0, 0x30, code], optional)));
			},
		};
		classes.push(klass);
		return klass;
	};
	const byte = () => make("ByteArray", "flash.utils", 0);
	const fileWith = (path) => [op(0x5d, q("File", pkg)), path, op(0x4a, q("File", pkg), 1)];
	const dyn = (code) => op(code, dynamic);
	const dynamic = names.push("dynamic") - 1;
	const data = [lex("File", pkg), call("store"), get("data")];
	// iffalse/iftrue instructions skip exactly the byte length of the first arm.
	const choose = (branch, first, second) => {
		const count = first.flat(Infinity).length;
		return [branch, count & 255, (count >>> 8) & 255, count >>> 16, first, second];
	};

	const mode = cls("FileMode", [VOID]);
	for (const value of ["READ", "WRITE"]) {
		mode.method(value, 0, [text(value.toLowerCase()), RET], { kind: 2, isStatic: true });
	}
	const source = [];
	for (const [filename, content] of resources) {
		source.push(L0, get("resources"), text("@app/" + filename), byte(), 0x2a, text(content), callVoid("writeUTFBytes", 1), dyn(0x61));
	}
	const f = cls("File", [L0, L1, set("path"), VOID], 1, [[str(""), 1]], [
		L0, 0x55, 0, set("resources"), source, VOID,
	]);
	// The File class object is sealed. Declare the resource map as a static slot.
	f.statics.push([encode(q("resources")), 0, 0, 0, 0]);
	f.method("applicationDirectory", 0, [fileWith(text("@app/")), RET], { kind: 2, isStatic: true });
	f.method("applicationStorageDirectory", 0, [fileWith(text("")), RET], { kind: 2, isStatic: true });
	f.method("store", 0, [lex("SharedObject", "flash.net"), text("henry-air"), text("/"), call("getLocal", 2), RET], { isStatic: true });
	f.method("resolvePath", 1, [fileWith([L0, get("path"), L1, 0xa0]), RET]);
	for (const prop of ["url", "nativePath"]) f.method(prop, 0, [L0, get("path"), RET], { kind: 2 });
	f.method("contents", 0, [
		lex("File", pkg), get("resources"), L0, get("path"), dyn(0x66), 0x2a,
		choose(0x12, [RET], [0x29, data, L0, get("path"), dyn(0x66), RET]),
	]);
	f.method("exists", 0, [L0, call("contents"), 0x76, RET], { kind: 2 });
	f.method("size", 0, [L0, call("contents"), 0x2a, choose(0x12, [get("length"), RET], [0x29, 0x24, 0, RET])], { kind: 2 });
	f.method("deleteFile", 0, [data, L0, get("path"), dyn(0x6a), 0x29, lex("File", pkg), call("store"), callVoid("flush"), VOID]);

	const stream = cls("FileStream", [VOID]);
	stream.method("open", 2, [
		L0, L1, set("file"), L0, L2, set("mode"),
		L2, text("read"), 0xab,
		choose(0x12, [L0, L1, call("contents"), set("buffer"), L0, get("buffer"), 0x24, 0, set("position"), VOID],
			[L0, byte(), set("buffer"), VOID]),
	]);
	stream.method("close", 0, [
		L0, get("mode"), text("write"), 0xab,
		choose(0x12, [data, L0, get("file"), get("path"), L0, get("buffer"), dyn(0x61),
			lex("File", pkg), call("store"), callVoid("flush")], [VOID]),
	]);
	for (const prop of ["bytesAvailable", "position"]) {
		stream.method(prop, 0, [L0, get("buffer"), get(prop), RET], { kind: 2 });
	}
	stream.method("position", 1, [L0, get("buffer"), L1, set("position"), VOID], { kind: 3 });
	for (const [name, args] of [["readUTF", 0], ["readUTFBytes", 1], ["writeUTF", 1], ["writeUTFBytes", 1], ["readBytes", 3], ["writeBytes", 3]]) {
		const optional = args === 3 ? [[0, 3], [0, 3]] : [];
		const body = [L0, get("buffer"), [L1, L2, L3].slice(0, args)];
		stream.method(name, args, [...body, name.startsWith("write") || name === "readBytes" ? [callVoid(name, args), VOID] : [call(name, args), RET]], { optional });
	}

	const parent = q("Object");
	const initCode = [L0, 0x30];
	for (const [index, klass] of classes.entries()) {
		initCode.push(0x65, 0, lex("Object"), 0x30, lex("Object"), op(0x58, index), 0x1d, op(0x68, klass.id));
	}
	const script = addMethod(0, [initCode, VOID]);
	const counted = (items) => [encode(items.length), items];
	const abc = Buffer.from([
		16, 0, 46, 0, 1, 1, 1,
		encode(strings.length), strings.slice(1).map(utf8),
		encode(namespaces.length), namespaces.slice(1).map((i) => [0x16, encode(i)]),
		2, 1, encode(ns("")),
		encode(names.length), names.slice(1).map((name) => name === "dynamic" ? [0x1b, 1] : [7, ...name.split(":").flatMap((n) => encode(Number(n)))]),
		counted(methods.map(({ args, optional }) => [
			encode(args), 0, Array(args).fill(0), 0, optional.length ? [8, encode(optional.length), optional.map(([value, kind]) => [encode(value), kind])] : 0,
		])),
		0,
		counted(classes.map((k) => [encode(k.id), encode(parent), 0, 0, encode(k.init), counted(k.instance)])),
		classes.map((k) => [encode(k.cinit), counted(k.statics)]),
		1, encode(script), counted(classes.map((k, i) => [encode(k.id), 4, 0, encode(i)])),
		counted(methods.map(({ args, code }, i) => [encode(i), 10, args + 1, i === script ? 0 : 3, i === script ? 2 : 5, encode(code.length), [...code], 0, 0])),
	].flat(Infinity));
	const payload = Buffer.concat([Buffer.from([1, 0, 0, 0]), Buffer.from("MCWebAirFiles\0"), abc]);
	const tag = Buffer.alloc(6);
	tag.writeUInt16LE((82 << 6) | 63);
	tag.writeUInt32LE(payload.length, 2);
	return Buffer.concat([tag, payload]);
}

// A fix for the LÖVE 11.4 web engine (love.js), applied to its text before it runs.
//
// This build has C++ exception catching turned off. When the engine raises an error
// (love::Exception: a missing file, a shader that doesn't compile, a bad image...), LÖVE's
// own try/catch around each Lua function never runs. The exception falls through to the
// nearest Lua protected call (pcall, a coroutine, the game's main loop), whose setjmp glue
// takes it for a normal return: Lua then goes on with its call stack half unwound. Return
// values go missing, pcall reports success with no message, and the game later hangs or
// stops drawing.
//
// The fix: that glue (invoke_vii, which runs luaD_rawrunprotected's protected function)
// checks whether a C++ exception reached it from Lua. If so it marks that protected call as
// failed, the way a Lua error would, so Lua's own error path unwinds and restores the stack
// and pcall returns false. The status used is Lua's memory-error one, as that needs no error
// value on the stack; the real message is kept in /tmp/love-engine-error.txt, which
// lovely-web/runtime.lua puts back in place of "not enough memory".
//
// Layouts (32-bit wasm, PUC Lua 5.1): lua_State tt byte at +4 (8 = thread), top +8,
// base +12, stack_last +28, stack +32, errorJmp +112; struct lua_longjmp { previous;
// jmp_buf b (156 bytes); status } puts status at +160.

const GLUE = 'function invoke_vii(index,a1,a2){var sp=stackSave();try{wasmTable.get(index)(a1,a2)}catch(e){stackRestore(sp);if(e!==e+0&&e!=="longjmp")throw e;';

const HELPER = `function __loveLuaCatch(e,L){try{
if(!L||(L&3)||L+120>HEAPU8.length||HEAPU8[L+4]!==8)return false;
var top=HEAP32[L+8>>2],base=HEAP32[L+12>>2],last=HEAP32[L+28>>2],stack=HEAP32[L+32>>2];
if(!(stack>0&&stack<=base&&base<=top&&top<=last+64))return false;
var lj=HEAP32[L+112>>2];if(!lj||(lj&3)||lj+164>HEAPU8.length||HEAP32[lj+160>>2]!==0)return false;
var msg="";try{msg=UTF8ToString(wasmTable.get(HEAP32[HEAP32[e>>2]+8>>2])(e))}catch(x){}
HEAP32[lj+160>>2]=4;
exceptionLast=0;var u=__ZSt18uncaught_exceptionv;if(u.uncaught_exceptions>0)u.uncaught_exceptions--;
try{FS.writeFile("/tmp/love-engine-error.txt",msg||"The game engine reported an error.")}catch(x){}
try{if(Module.onEngineError)Module.onEngineError(msg)}catch(x){}
return true}catch(x){return false}}
`;

/** The love.js text with the fix in, or unchanged when it isn't the build this was made for. */
export function fixLoveJs(text) {
	if (!text.includes(GLUE) || text.includes("__loveLuaCatch")) return text;
	// (the helper goes inside love.js's closure, next to the glue, to reach HEAP32, FS and the rest)
	return text.split(GLUE).join(HELPER + GLUE + 'if(e!=="longjmp"&&__loveLuaCatch(e,a1))return;');
}

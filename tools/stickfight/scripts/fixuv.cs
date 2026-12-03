// TextMeshPro 1.0.55 was built against Unity 5.6, where UIVertex.uv0..uv3 were
// Vector2 fields; since Unity 2018 they're Vector4, and Unity's linker stops
// at the old field references. This rewrites them: a Vector2 stored into one
// is widened first, and one read back is narrowed after.
//   mono fixuv.exe <in.dll> <out.dll> <dir of the game's Managed DLLs>
// Prints how many references it changed (0: nothing to do, out not written).
using System;
using System.Linq;
using Mono.Cecil;
using Mono.Cecil.Cil;

static class FixUv
{
	static int Main(string[] args)
	{
		var resolver = new DefaultAssemblyResolver();
		resolver.AddSearchDirectory(args[2]);
		var module = ModuleDefinition.ReadModule(args[0], new ReaderParameters { AssemblyResolver = resolver, ReadingMode = ReadingMode.Immediate });
		int changed = 0;
		foreach (TypeDefinition type in module.GetTypes())
		{
			foreach (MethodDefinition method in type.Methods.Where(m => m.HasBody))
			{
				ILProcessor il = method.Body.GetILProcessor();
				foreach (Instruction ins in method.Body.Instructions.ToList())
				{
					var field = ins.Operand as FieldReference;
					if (field == null || field.DeclaringType.FullName != "UnityEngine.UIVertex" || !field.Name.StartsWith("uv") || field.FieldType.FullName != "UnityEngine.Vector2") continue;
					var vector2 = field.FieldType;
					var vector4 = new TypeReference("UnityEngine", "Vector4", module, vector2.Scope, true);
					if (ins.OpCode == OpCodes.Stfld)
					{
						var widen = new MethodReference("op_Implicit", vector4, vector4);
						widen.Parameters.Add(new ParameterDefinition(vector2));
						il.InsertBefore(ins, il.Create(OpCodes.Call, module.ImportReference(widen)));
					}
					else if (ins.OpCode == OpCodes.Ldfld)
					{
						var narrow = new MethodReference("op_Implicit", vector2, vector4);
						narrow.Parameters.Add(new ParameterDefinition(vector4));
						il.InsertAfter(ins, il.Create(OpCodes.Call, module.ImportReference(narrow)));
					}
					else
					{
						Console.Error.WriteLine("fixuv: can't rewrite " + ins.OpCode + " of " + field.Name + " in " + method.FullName);
						return 1;
					}
					ins.Operand = new FieldReference(field.Name, vector4, field.DeclaringType);
					changed++;
				}
			}
		}
		if (changed > 0) module.Write(args[1]);
		Console.WriteLine(changed);
		return 0;
	}
}

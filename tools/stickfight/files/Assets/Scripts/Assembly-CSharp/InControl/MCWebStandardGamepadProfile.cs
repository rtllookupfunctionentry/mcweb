namespace InControl
{
	// Any controller in the browser build. Browsers report a controller they
	// know in the W3C "standard" layout (Chrome adds "STANDARD GAMEPAD" to its
	// name): buttons A B X Y, bumpers, triggers, back, start, stick clicks,
	// d-pad up down left right, then home; axes left X/Y, right X/Y (down is
	// positive, as on Windows). Others are read the same way, as best they can be.
	[AutoDiscover]
	public class MCWebStandardGamepadProfile : UnityInputDeviceProfile
	{
		public MCWebStandardGamepadProfile()
		{
			base.Name = "Controller";
			base.Meta = "A standard gamepad in the browser";
			base.IncludePlatforms = new string[1] { "WEBGL" };
			// This InControl reads Unity "2021.3" as version 2021 and only takes
			// profiles up to Unity 9; without this the controller is an unknown
			// device whose buttons only join the game.
			base.MaxUnityVersion = new VersionInfo(9999, 0, 0, 0);
			JoystickRegex = new string[1] { "STANDARD GAMEPAD" };
			LastResortRegex = ".";
			base.ButtonMappings = new InputControlMapping[16]
			{
				Map("A", InputControlType.Action1, 0),
				Map("B", InputControlType.Action2, 1),
				Map("X", InputControlType.Action3, 2),
				Map("Y", InputControlType.Action4, 3),
				Map("Left Bumper", InputControlType.LeftBumper, 4),
				Map("Right Bumper", InputControlType.RightBumper, 5),
				Map("Left Trigger", InputControlType.LeftTrigger, 6),
				Map("Right Trigger", InputControlType.RightTrigger, 7),
				Map("Back", InputControlType.Back, 8),
				Map("Start", InputControlType.Start, 9),
				Map("Left Stick Button", InputControlType.LeftStickButton, 10),
				Map("Right Stick Button", InputControlType.RightStickButton, 11),
				Map("DPad Up", InputControlType.DPadUp, 12),
				Map("DPad Down", InputControlType.DPadDown, 13),
				Map("DPad Left", InputControlType.DPadLeft, 14),
				Map("DPad Right", InputControlType.DPadRight, 15)
			};
			base.AnalogMappings = new InputControlMapping[8]
			{
				UnityInputDeviceProfile.LeftStickLeftMapping(UnityInputDeviceProfile.Analog0),
				UnityInputDeviceProfile.LeftStickRightMapping(UnityInputDeviceProfile.Analog0),
				UnityInputDeviceProfile.LeftStickUpMapping(UnityInputDeviceProfile.Analog1),
				UnityInputDeviceProfile.LeftStickDownMapping(UnityInputDeviceProfile.Analog1),
				UnityInputDeviceProfile.RightStickLeftMapping(UnityInputDeviceProfile.Analog2),
				UnityInputDeviceProfile.RightStickRightMapping(UnityInputDeviceProfile.Analog2),
				UnityInputDeviceProfile.RightStickUpMapping(UnityInputDeviceProfile.Analog3),
				UnityInputDeviceProfile.RightStickDownMapping(UnityInputDeviceProfile.Analog3)
			};
		}

		private static InputControlMapping Map(string handle, InputControlType target, int button)
		{
			return new InputControlMapping
			{
				Handle = handle,
				Target = target,
				Source = UnityInputDeviceProfile.Button(button)
			};
		}
	}
}

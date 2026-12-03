// The emergency button (EmergencyMinigame): its glass lid is up when you may
// call a meeting, and the bubble under it says how many you have left; with
// none left, while you must wait, or during a crisis the lid stays down.
// Pressing the button calls the meeting.
import { Minigame, registerMinigame } from "../minigame.js";

const S = { left: 158, wait: 159, crisis: 160 };

class EmergencyMinigame extends Minigame {
	begin() {
		this.shut = this.node(this.f.ClosedLid);
		this.opened = this.node(this.f.OpenLid);
		this.button = this.node(this.f.meetingButton);
		this.ready = false;
	}

	update() {
		// app.emergency(): { name, left (meetings), wait (seconds), crisis }
		const st = this.app.emergency?.() || { name: "", left: 1, wait: 0, crisis: false };
		let text, num = "";
		this.ready = false;
		if (st.crisis) text = this.str(S.crisis);
		else if (st.left <= 0) { text = this.str(S.left, st.name); num = "0"; }
		else if (st.wait > 0) { text = this.str(S.wait); num = `${Math.ceil(st.wait)}s`; }
		else { text = this.str(S.left, st.name); num = String(st.left); this.ready = true; }
		this.s.text(this.f.StatusText.node, text);
		this.s.text(this.f.NumberText.node, num);
		this.shut.on = !this.ready;
		this.opened.on = this.ready;
	}

	grab() { return [this.button]; }

	press(x, y, node) {
		if (node !== this.button || !this.ready || this.state !== "open") return;
		this.ready = false;
		this.sound(this.f.ButtonSound);
		this.app.callMeeting?.();
		this.close();
	}
}

registerMinigame("EmergencyMinigame", EmergencyMinigame);

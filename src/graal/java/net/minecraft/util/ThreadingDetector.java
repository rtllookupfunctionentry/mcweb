package net.minecraft.util;

import net.minecraft.CrashReport;
import net.minecraft.ReportedException;

/**
 * Browser seam for Minecraft's paletted-container misuse detector.
 *
 * Vanilla takes a {@code Semaphore} and a {@code ReentrantLock} around every
 * {@code PalettedContainer} write to catch two threads touching one section.
 * WasmGC runs each realm on a single thread, so that race cannot happen, yet
 * the lock pair cost ~1.2% of the server Worker while generating terrain.
 * A plain flag keeps the one failure still possible here (re-entering a
 * container while it is being modified) and reports it the same way.
 */
public class ThreadingDetector {
    private final String name;
    private boolean locked;

    public ThreadingDetector(String name) {
        this.name = name;
    }

    public void checkAndLock() {
        if (locked) {
            throw makeThreadingException(name, Thread.currentThread());
        }
        locked = true;
    }

    public void checkAndUnlock() {
        locked = false;
    }

    public static ReportedException makeThreadingException(String name, Thread thread) {
        String error = "Accessing " + name + " from multiple threads";
        CrashReport report = new CrashReport("Accessing " + name + " from multiple threads",
                new IllegalStateException(error));
        report.addCategory("Thread dumps").setDetail("Thread dumps", thread.getName());
        return new ReportedException(report);
    }
}

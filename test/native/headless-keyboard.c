// Exercise the real macOS key handler without installing a hook or posting input.
// Keeping the main thread blocked reproduces a headless Node process's run loop.
#include <pthread.h>
#include <stdio.h>
#include <stdlib.h>
#include "input_hook.c"

static int downs = 0;
static int ups = 0;
static int wrong_event = 0;
static uint16_t expected_modifiers = MASK_CTRL | MASK_ALT;

static void receive_event(uiohook_event *received) {
    if (received->data.keyboard.keycode != VC_M
        || !!(received->mask & (MASK_CTRL)) != !!(expected_modifiers & (MASK_CTRL))
        || !!(received->mask & (MASK_ALT)) != !!(expected_modifiers & (MASK_ALT))
        || !!(received->mask & (MASK_SHIFT)) != !!(expected_modifiers & (MASK_SHIFT))
        || !!(received->mask & (MASK_META)) != !!(expected_modifiers & (MASK_META))) {
        fprintf(stderr, "Unexpected modifiers for M: expected %#x, received %#x\n",
                expected_modifiers, received->mask);
        wrong_event = 1;
    }
    if (received->type == EVENT_KEY_PRESSED) downs++;
    if (received->type == EVENT_KEY_RELEASED) ups++;
    printf("{\"type\":\"%s\",\"keycode\":%u,\"ctrlKey\":%s,\"altKey\":%s,\"shiftKey\":%s,\"metaKey\":%s}\n",
            received->type == EVENT_KEY_PRESSED ? "keydown" : "keyup",
            received->data.keyboard.keycode,
            received->mask & (MASK_CTRL) ? "true" : "false",
            received->mask & (MASK_ALT) ? "true" : "false",
            received->mask & (MASK_SHIFT) ? "true" : "false",
            received->mask & (MASK_META) ? "true" : "false");
}

static void *send_events(void *unused) {
    (void) unused;
    event_loop = CFRunLoopGetCurrent();
    tis_keycode_message = calloc(1, sizeof(TISKeycodeMessage));
    *(void **) (&dispatch_sync_f_f) = dlsym(RTLD_DEFAULT, "dispatch_sync_f");
    dispatch_main_queue_s = dlsym(RTLD_DEFAULT, "_dispatch_main_q");
    hook_set_dispatch_proc(receive_event);
    set_modifier_mask(MASK_CTRL_L | MASK_ALT_L);

    CGEventRef key = CGEventCreateKeyboardEvent(NULL, kVK_ANSI_M, true);
    CGEventSetFlags(key, kCGEventFlagMaskControl | kCGEventFlagMaskAlternate);
    for (int index = 0; index < 3; index++) {
        process_key_pressed(index * 2, key);
        process_key_released(index * 2 + 1, key);
    }
    // A release can be missed while input is restricted or the tap is disabled.
    // The next M event itself says that neither modifier is held.
    expected_modifiers = 0;
    CGEventSetFlags(key, 0);
    for (int index = 0; index < 3; index++) {
        hook_event_proc(NULL, kCGEventKeyDown, key, NULL);
        hook_event_proc(NULL, kCGEventKeyUp, key, NULL);
    }
    // Exercise every aggregate combination against both empty and stale caches.
    // This covers missing presses, partial shortcuts, and extra held modifiers.
    for (int stale = 0; stale < 2; stale++) {
        for (int combination = 0; combination < 16; combination++) {
            current_modifiers = stale ? MASK_CTRL_R | MASK_ALT_R | MASK_SHIFT_R | MASK_META_R : 0;
            CGEventFlags flags = 0;
            expected_modifiers = 0;
            if (combination & 1) { flags |= kCGEventFlagMaskControl; expected_modifiers |= MASK_CTRL; }
            if (combination & 2) { flags |= kCGEventFlagMaskAlternate; expected_modifiers |= MASK_ALT; }
            if (combination & 4) { flags |= kCGEventFlagMaskShift; expected_modifiers |= MASK_SHIFT; }
            if (combination & 8) { flags |= kCGEventFlagMaskCommand; expected_modifiers |= MASK_META; }
            CGEventSetFlags(key, flags);
            hook_event_proc(NULL, kCGEventKeyDown, key, NULL);
            hook_event_proc(NULL, kCGEventKeyUp, key, NULL);
        }
    }
    CFRelease(key);
    free(tis_keycode_message);
    tis_keycode_message = NULL;
    return NULL;
}

int main(void) {
    // Establish Cocoa's main thread before creating the event-handler thread.
    CFRunLoopGetMain();
    pthread_t worker;
    if (pthread_create(&worker, NULL, send_events, NULL) != 0) return 2;
    pthread_join(worker, NULL);
    if (downs != 38 || ups != 38 || wrong_event) return 3;
    puts("PASS: three Control+Option+M presses and releases delivered without a main run loop.");
    puts("PASS: plain M has no modifiers after missed modifier releases.");
    puts("PASS: all modifier combinations follow current event flags.");
    return 0;
}

// Exercise the real macOS key handler without installing a hook or posting input.
// Keeping the main thread blocked reproduces a headless Node process's run loop.
#include <pthread.h>
#include <stdio.h>
#include <stdlib.h>
#include "input_hook.c"

static int downs = 0;
static int ups = 0;
static int wrong_event = 0;

static void receive_event(uiohook_event *received) {
    if (received->data.keyboard.keycode != VC_M
        || !(received->mask & (MASK_CTRL)) || !(received->mask & (MASK_ALT))) {
        wrong_event = 1;
    }
    if (received->type == EVENT_KEY_PRESSED) downs++;
    if (received->type == EVENT_KEY_RELEASED) ups++;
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
    for (int index = 0; index < 3; index++) {
        process_key_pressed(index * 2, key);
        process_key_released(index * 2 + 1, key);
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
    if (downs != 3 || ups != 3 || wrong_event) return 3;
    puts("PASS: three Control+Option+M presses and releases delivered without a main run loop.");
    return 0;
}

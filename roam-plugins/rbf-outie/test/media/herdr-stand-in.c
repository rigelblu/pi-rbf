// Stands in for herdr in a test: `pane current` names the pane's terminal, `server` runs what's put in $HERDR_TEST/run.sh, and anything else just stays, as an
// attach does. Each stays until $HERDR_TEST/stop is there. As in herdr 0.9.5, the pane is the one after `--pane`, else $HERDR_PANE_ID, else the one with the focus.
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
int main(int argc, char **argv) {
	if (argc > 2 && !strcmp(argv[1], "pane")) {
		const char *pane = argc > 4 && !strcmp(argv[3], "--pane") ? argv[4] : getenv("HERDR_PANE_ID");
		return printf("{\"result\":{\"pane\":{\"terminal_id\":\"%s\"}}}\n", pane && !strcmp(pane, "p1") ? "term_test1" : "term_focus") < 0;
	}
	const char *root = getenv("HERDR_TEST");
	if (!root) return 1;
	char stop[1024], file[1024], ran[1024], line[2200];
	snprintf(stop, sizeof stop, "%s/stop", root);
	snprintf(file, sizeof file, "%s/run.sh", root);
	snprintf(ran, sizeof ran, "%s/running.sh", root);
	while (access(stop, F_OK)) {
		if (!strcmp(argv[argc - 1], "server") && !access(file, R_OK) && !rename(file, ran)) {
			snprintf(line, sizeof line, "/bin/sh '%s'", ran);
			if (system(line)) perror("run");
		}
		usleep(100000);
	}
	return 0;
}

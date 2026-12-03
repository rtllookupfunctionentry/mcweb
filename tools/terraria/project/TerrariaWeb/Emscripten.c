// Native helpers linked into the browser build.
#define _GNU_SOURCE
#include <dirent.h>
#include <emscripten/wasmfs.h>
#include <errno.h>
#include <fcntl.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <unistd.h>

// Mounts the browser's Origin Private File System at /libsdl. The page puts the
// game's Content folder there; saves go there too, so they survive reloads.
int mount_opfs(void) {
	backend_t opfs = wasmfs_create_opfs_backend();
	return wasmfs_create_directory("/libsdl", 0777, opfs);
}

// A growing string.
typedef struct { char* data; size_t length, size; } text_t;

static int append(text_t* t, const char* s, size_t n) {
	if (t->length + n + 1 > t->size) {
		size_t size = t->size ? t->size * 2 : 65536;
		while (size < t->length + n + 1) size *= 2;
		char* data = realloc(t->data, size);
		if (!data) return -1;
		t->data = data;
		t->size = size;
	}
	memcpy(t->data + t->length, s, n);
	t->length += n;
	t->data[t->length] = 0;
	return 0;
}

// Lists the files under root whose names end in suffix, one per line as
// root/folder/name, in the order .NET's Directory.GetFiles(root, "*" + suffix,
// SearchOption.AllDirectories) gives: each folder's files as the folder lists
// them, folders breadth first. Each folder is read in a few large reads (the
// C library's readdir reads 7 entries at a time). Returns a string for
// free_files, or NULL with errno set.
char* list_files(const char* root, const char* suffix) {
	enum { BufferSize = 512 * 1024 };
	size_t suffixLength = strlen(suffix);
	char* buffer = malloc(BufferSize);
	// Folders still to read: '\n'-separated paths in queue, from position next on.
	text_t queue = {0}, files = {0};
	size_t next = 0;
	int failed = !buffer || append(&queue, root, strlen(root)) || append(&queue, "\n", 1) || append(&files, "", 0);
	while (!failed && next < queue.length) {
		size_t end = strchr(queue.data + next, '\n') - queue.data;
		size_t dirLength = end - next;
		char* dir = strndup(queue.data + next, dirLength);
		next = end + 1;
		int fd = dir ? open(dir, O_RDONLY | O_DIRECTORY) : -1;
		if (fd < 0) { free(dir); failed = 1; break; }
		for (;;) {
			int read = getdents(fd, (struct dirent*)buffer, BufferSize);
			if (read <= 0) { failed = read < 0; break; }
			for (int at = 0; at < read && !failed;) {
				struct dirent* entry = (struct dirent*)(buffer + at);
				at += entry->d_reclen;
				const char* name = entry->d_name;
				if (!strcmp(name, ".") || !strcmp(name, "..")) continue;
				size_t nameLength = strlen(name);
				int type = entry->d_type;
				if (type != DT_DIR && type != DT_REG) {
					// What a link or unknown entry is (none in Content, but .NET checks too).
					char* path = malloc(dirLength + nameLength + 2);
					struct stat st;
					type = DT_UNKNOWN;
					if (path) {
						memcpy(path, dir, dirLength);
						path[dirLength] = '/';
						memcpy(path + dirLength + 1, name, nameLength + 1);
						if (!stat(path, &st)) type = S_ISDIR(st.st_mode) ? DT_DIR : DT_REG;
						free(path);
					}
				}
				if (type == DT_DIR) {
					failed = append(&queue, dir, dirLength) || append(&queue, "/", 1)
						|| append(&queue, name, nameLength) || append(&queue, "\n", 1);
				} else if (type == DT_REG && nameLength >= suffixLength && !strcmp(name + nameLength - suffixLength, suffix)) {
					failed = append(&files, dir, dirLength) || append(&files, "/", 1)
						|| append(&files, name, nameLength) || append(&files, "\n", 1);
				}
			}
		}
		close(fd);
		free(dir);
	}
	int error = errno;
	free(buffer);
	free(queue.data);
	if (failed) {
		free(files.data);
		errno = error ? error : ENOMEM;
		return NULL;
	}
	return files.data;
}

void free_files(char* files) {
	free(files);
}

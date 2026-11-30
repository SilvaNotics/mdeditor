#ifndef MDEDITOR_INTERNAL_H
#define MDEDITOR_INTERNAL_H

#include "mdeditor.h"

typedef struct {
    mdeditor_buffer value;
    size_t capacity;
    size_t limit;
    int status;
} buffer_builder;

int mdeditor_valid_utf8(const char *data, size_t len);
void mdeditor_append(buffer_builder *buffer, const char *data, size_t len);

#endif

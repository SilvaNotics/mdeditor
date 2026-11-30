#include "internal.h"
#include "md4c-html.h"

#include <stdlib.h>
#include <string.h>

int mdeditor_valid_utf8(const char *data, size_t len)
{
    const unsigned char *bytes = (const unsigned char *)data;
    while (len != 0) {
        unsigned lead = *bytes++;
        --len;
        if (lead < 0x80)
            continue;
        if (lead < 0xc2 || lead > 0xf4)
            return 0;
        size_t count = lead < 0xe0 ? 1 : lead < 0xf0 ? 2 : 3;
        if (count > len ||
            (lead == 0xe0 && bytes[0] < 0xa0) || (lead == 0xed && bytes[0] > 0x9f) ||
            (lead == 0xf0 && bytes[0] < 0x90) || (lead == 0xf4 && bytes[0] > 0x8f))
            return 0;
        len -= count;
        while (count-- != 0) {
            if ((*bytes++ & 0xc0) != 0x80)
                return 0;
        }
    }
    return 1;
}

void mdeditor_append(buffer_builder *buffer, const char *data, size_t len)
{
    if (buffer->status != MDEDITOR_OK)
        return;
    if (len > buffer->limit - buffer->value.len) {
        buffer->status = MDEDITOR_LIMIT;
        return;
    }
    size_t needed = buffer->value.len + len + 1;
    if (needed > buffer->capacity) {
        size_t capacity = buffer->capacity ? buffer->capacity : 4096;
        const size_t maximum = buffer->limit + 1;
        while (capacity < needed)
            capacity = capacity <= maximum / 2 ? capacity * 2 : maximum;
        char *next = realloc(buffer->value.data, capacity);
        if (!next) {
            buffer->status = MDEDITOR_MEMORY;
            return;
        }
        buffer->value.data = next;
        buffer->capacity = capacity;
    }
    memcpy(buffer->value.data + buffer->value.len, data, len);
    buffer->value.len += len;
    buffer->value.data[buffer->value.len] = '\0';
}

static void append_html(const MD_CHAR *data, MD_SIZE len, void *context)
{
    mdeditor_append(context, data, len);
}

int mdeditor_render(const char *data, size_t len, int preview, mdeditor_buffer *out)
{
    if (!out)
        return MDEDITOR_ARGUMENT;
    *out = (mdeditor_buffer){0};
    if (!data)
        return MDEDITOR_ARGUMENT;
    if (len > MDEDITOR_MAX_DOCUMENT_BYTES)
        return MDEDITOR_LIMIT;
    if (!mdeditor_valid_utf8(data, len))
        return MDEDITOR_UTF8;

    buffer_builder buffer = { .limit = MDEDITOR_MAX_HTML_BYTES };
    mdeditor_append(&buffer, "", 0);
    unsigned flags = MD_DIALECT_GITHUB | MD_FLAG_NOHTML;
    if (preview)
        flags |= MD_FLAG_LATEXMATHSPANS;
    if (buffer.status == MDEDITOR_OK &&
        md_html(data, (MD_SIZE)len, append_html, &buffer, flags, MD_HTML_FLAG_SKIP_UTF8_BOM) != 0 &&
        buffer.status == MDEDITOR_OK)
        buffer.status = MDEDITOR_RENDER;
    if (buffer.status == MDEDITOR_OK)
        *out = buffer.value;
    else
        free(buffer.value.data);
    return buffer.status;
}

const char *mdeditor_error(int status)
{
    switch (status) {
    case MDEDITOR_OK: return "Success";
    case MDEDITOR_ARGUMENT: return "Invalid argument";
    case MDEDITOR_IO: return "File operation failed";
    case MDEDITOR_UTF8: return "Expected valid UTF-8";
    case MDEDITOR_MEMORY: return "Out of memory";
    case MDEDITOR_LIMIT: return "Document exceeds 16 MiB or rendered HTML exceeds 64 MiB";
    default: return "Markdown rendering failed";
    }
}

void mdeditor_free(void *data)
{
    free(data);
}

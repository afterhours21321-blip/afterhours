function validate_command(schema, command) {
  const valid_name = value => typeof value === "string" && /^[a-z][a-z0-9_]{0,31}$/.test(value);
  const description = value => typeof value === "string" && value.trim().length > 0 && value.length <= 100;
  const invalid = path => {
    throw new Error(`Invalid command definition at ${path}`);
  };
  if (!valid_name(schema?.name) || !description(schema.description) || typeof command.execute !== "function")
    invalid(schema?.name ?? "root");
  function walk(options, path, parent) {
    if (!Array.isArray(options) || options.length > 25) invalid(path);
    const names = new Set();
    let optional = false;
    const nested = options.some(o => o.type < 3);
    for (const o of options) {
      if (
        !valid_name(o.name) ||
        !description(o.description) ||
        names.has(o.name) ||
        !Number.isInteger(o.type) ||
        o.type < 1 ||
        o.type > 11
      )
        invalid(path);
      names.add(o.name);
      const child = `${path}/${o.name}`;
      if ((nested && o.type > 2) || (parent === 1 && o.type <= 2) || (parent === 2 && o.type !== 1)) invalid(child);
      if (o.type <= 2) walk(o.options ?? [], child, o.type);
      else {
        if ((o.required && optional) || o.options || o.choices?.length > 25) invalid(child);
        if (o.autocomplete && (typeof command.autocomplete !== "function" || o.choices || ![3, 4, 10].includes(o.type)))
          invalid(child);
        if (!o.required) optional = true;
      }
    }
  }
  walk(schema.options ?? [], schema.name, 0);
}

module.exports = { validate_command };

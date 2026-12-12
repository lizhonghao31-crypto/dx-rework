-- M1 empty structure only. Release 0218 customer table definition; no customer rows or assignments.
CREATE TABLE digital_production_customers (
  code text PRIMARY KEY, name text NOT NULL,
  product_groups text[] NOT NULL CHECK(cardinality(product_groups)>0), enabled boolean NOT NULL DEFAULT true
);

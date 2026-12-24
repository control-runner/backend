export interface Brand {
  id: string;
  name: string;
  protocol: 'roku-ecp';
  port: number;
}

export interface BrandRepository {
  list(): Promise<Brand[]>;
}
